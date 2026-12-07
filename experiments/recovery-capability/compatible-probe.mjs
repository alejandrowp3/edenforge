// Experimental only: no Team Share data or production migration is implemented.
import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {checkedProcess,isolatedEnvironment} from './cli-harness.mjs';
import {installBarrier} from './install-barrier.mjs';
import {mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/neon-serverless/migrator';
import {openDatabase} from '../../src/server/db/connection.ts';
import {seedCatalog} from '../../src/server/db/catalog.ts';
import {withCollectionSession} from '../../src/server/db/collection.ts';
import {mutateCloudCollection, readCloudCollection} from '../../src/server/db/cloud.ts';
import {backupCloudDatabase, fenceAndExportCloudLedger, restoreCloudDatabase} from '../../src/server/db/team-recovery.ts';
import {purgeAccount} from '../../src/server/db/account-lifecycle.ts';
import {manageShare} from '../../src/server/db/shares.ts';
import {mutateTeams} from '../../src/server/db/teams.ts';
import {teamCommandSchema} from '../../src/features/team-builder/cloud-contract.ts';

const owner = new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
const runtime = new URL(process.env.EDENFORGE_TEST_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(runtime.pathname,owner.pathname);
assert.equal(runtime.hostname.replace('-pooler.','.'),owner.hostname);
const root = openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
const suffix = randomBytes(6).toString('hex');
const names = [], handles = [];
const key = randomBytes(32);
mkdirSync('.playwright-cli',{recursive:true});
const artifactDir=resolve('.playwright-cli/capability-artifacts-'+suffix);
mkdirSync(artifactDir);
const session = (db,user,callback) => withCollectionSession(async () => ({user:{id:user}}),callback,db);
const capability = db => new Proxy(db,{get(target,prop,receiver) {
  if (prop !== 'transaction') return Reflect.get(target,prop,receiver);
  return (fn,options) => target.transaction(async tx => {
    await tx.execute(sql`select set_config('edenforge.capability','v3',true)`);
    return fn(tx);
  },options);
}});
async function create(label,barrier=true) {
  const name = 'edenforge_cap_compat_'+label+'_'+suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`); names.push(name);
  const a=new URL(owner), r=new URL(runtime); a.pathname='/'+name; r.pathname='/'+name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=a.href;
  process.env.EDENFORGE_TEST_DATABASE_URL=r.href;
  const admin=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
  const app=openDatabase('EDENFORGE_TEST_DATABASE_URL'); handles.push(admin,app);
  await migrate(admin.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});
  await seedCatalog(admin.db);
  const [{source_id}] = (await admin.db.execute(sql`select source_id from edenforge.cloud_team_control`)).rows;
  if(barrier) await installBarrier(admin.db);
  return {name,admin,app,endpoint:a.href,sourceId:source_id};
}
try {
  const source=await create('source'), target=await create('target'), v2=await create('v2',false);
  const user='synthetic-capability-probe';
  const saved=await session(source.app.db,user,(tx,id)=>mutateCloudCollection(tx,id,{
    revision:0,mutationId:randomUUID(),operation:{kind:'patch',patch:{forms:{aldo:{owned:true}},points:{aldo:7}}},
  }));
  assert.equal(saved.snapshot.revision,1);
  const privacy={stellar:false,rarity:false,points:true};
  async function share() {
    return session(source.app.db,user,async (tx,id)=>{
      const preview=await manageShare(tx,id,{action:'preview',revision:1,privacy},'http://localhost:3000');
      return manageShare(tx,id,{action:'create',revision:1,privacy,review:preview.body.review,expiration:'never'},'http://localhost:3000');
    });
  }
  const active=await share(), revoked=await share(), expired=await share();
  assert.equal(active.status,201); assert.equal(revoked.status,201); assert.equal(expired.status,201);
  await capability(source.admin.db).transaction(async tx=>{
    await tx.execute(sql`update edenforge.collection_shares set created_at=now()-interval '2 days', expires_at=now()-interval '1 day' where id=${expired.body.id}`);
  });
  const [{generation}] = (await source.admin.db.execute(sql`update edenforge.capability_probe_control set state='ready' returning generation`)).rows;
  const issue=()=>{const h=Date.now().toString(16).padStart(12,'0');return h.slice(0,8)+'-'+h.slice(8)+'-7'+randomUUID().slice(15)};
  const send=operation=>session(source.app.db,user,(tx,id)=>mutateTeams(tx,id,teamCommandSchema.parse({generation,commandId:issue(),operation})));
  const team=await send({kind:'create',name:'Synthetic retained team'});
  const deletedTeam=await send({kind:'create',name:'Synthetic deleted team'});
  assert.ok(team.teams[0].teamId);
  const teamBefore=(await source.admin.db.execute(sql`select team_id,revision,team from edenforge.teams where user_id=${user} and team_id=${team.teams[0].teamId}`)).rows[0];
  await session(source.app.db,'synthetic-deleted-account',(tx,id)=>mutateCloudCollection(tx,id,{
    revision:0,mutationId:randomUUID(),operation:{kind:'patch',patch:{forms:{aldo:{owned:true}},points:{aldo:1}}},
  }));
  const backup=await backupCloudDatabase(capability(source.admin.db),key,source.endpoint);
  await session(source.app.db,user,(tx,id)=>manageShare(tx,id,{action:'revoke',id:revoked.body.id},'http://localhost:3000'));
  await send({kind:'delete',teamId:deletedTeam.teams[0].teamId,revision:1});
  await purgeAccount(capability(source.admin.db),'synthetic-deleted-account');
  const afterBackup=await session(source.app.db,user,(tx,id)=>mutateCloudCollection(tx,id,{
    revision:1,mutationId:randomUUID(),operation:{kind:'patch',patch:{forms:{},points:{aldo:9}}},
  }));
  assert.equal(afterBackup.snapshot.revision,2);
  const ledger=await fenceAndExportCloudLedger(capability(source.admin.db),key,source.endpoint);
  await assert.rejects(capability(source.admin.db).transaction(tx=>tx.execute(sql`update edenforge.cloud_team_control set state='ready'`)));
  const backupPath=resolve(artifactDir,'backup'), ledgerPath=resolve(artifactDir,'ledger');
  writeFileSync(backupPath,backup,{mode:0o600}); writeFileSync(ledgerPath,ledger,{mode:0o600});
  const tables=['collection_forms','identity_progress','collection_revisions','collection_shares','account_deletions','teams','team_deletions','team_receipts','team_receipt_counts','capability_probe_control'];
  const snapshot=async()=>{const result={};for(const table of tables)result[table]=(await target.admin.db.execute(sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) as content from edenforge.${sql.identifier(table)} t`)).rows[0].content;return result;};
  const before=await snapshot();
  checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','restore',backupPath,ledgerPath,owner.hostname,target.name,target.sourceId],{
    env:isolatedEnvironment(target.endpoint,key.toString('base64')),timeout:60000,
  },1,/maintenance capability required/);
  const after=await snapshot();
  assert.deepEqual(after,before);
  const targetBefore=(await target.admin.db.execute(sql`select (select count(*)::int from edenforge.collection_revisions) as collections,(select count(*)::int from edenforge.teams) as teams,(select count(*)::int from edenforge.account_deletions) as deletions`)).rows[0];
  assert.deepEqual(targetBefore,{collections:0,teams:0,deletions:0});
  checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','restore',backupPath,ledgerPath,owner.hostname,v2.name,v2.sourceId],{
    env:isolatedEnvironment(v2.endpoint,key.toString('base64')),timeout:60000,
  },0,/Restored with a verified recovery fence/);
  const validV2=await session(v2.app.db,user,(tx,id)=>readCloudCollection(tx,id));
  assert.equal(validV2.revision,1);assert.equal(validV2.collection.points.aldo,7);
  const v2Snapshot=async()=>{const result={};for(const table of tables){const actual=table==='capability_probe_control'?'cloud_team_control':table;result[table]=(await v2.admin.db.execute(sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) as content from edenforge.${sql.identifier(actual)} t`)).rows[0].content;}return result;};
  const occupiedBefore=await v2Snapshot();
  checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','restore',backupPath,ledgerPath,owner.hostname,v2.name,v2.sourceId],{
    env:isolatedEnvironment(v2.endpoint,key.toString('base64')),timeout:60000,
  },1,/Refusing to restore over existing player data/);
  assert.deepEqual(await v2Snapshot(),occupiedBefore);
  const unrelatedLedger=await fenceAndExportCloudLedger(v2.admin.db,key,v2.endpoint);
  await assert.rejects(restoreCloudDatabase(capability(target.admin.db),{database:target.name,sourceId:target.sourceId},async()=>({encrypted:backup,signed:unrelatedLedger}),key));
  assert.equal((await target.admin.db.execute(sql`select state from edenforge.capability_probe_control`)).rows[0].state,'restore-blocked');
  await assert.rejects(restoreCloudDatabase(capability(target.admin.db),{database:target.name,sourceId:target.sourceId},async()=>({encrypted:backup,signed:'invalid'}),key));
  assert.equal((await target.admin.db.execute(sql`select state from edenforge.capability_probe_control`)).rows[0].state,'restore-blocked');
  await restoreCloudDatabase(capability(target.admin.db),{database:target.name,sourceId:target.sourceId},async()=>({encrypted:backup,signed:ledger}),key);
  const restored=await session(target.app.db,user,(tx,id)=>readCloudCollection(tx,id));
  assert.equal(restored.revision,1);
  assert.equal(restored.collection.points.aldo,7);
  const teamAfter=(await target.admin.db.execute(sql`select team_id,revision,team from edenforge.teams where user_id=${user} and team_id=${team.teams[0].teamId}`)).rows[0];
  assert.deepEqual(teamAfter,teamBefore);
  const tombstones=(await target.admin.db.execute(sql`select user_id,team_id from edenforge.team_deletions`)).rows;
  assert.deepEqual(tombstones,[{user_id:user,team_id:deletedTeam.teams[0].teamId}]);
  const deletedDigest=createHash('sha256').update('synthetic-deleted-account').digest('hex');
  assert.equal((await target.admin.db.execute(sql`select count(*)::int as n from edenforge.account_deletions where account_digest=${deletedDigest}`)).rows[0].n,1);
  await assert.rejects(session(target.app.db,'synthetic-deleted-account',(tx,id)=>readCloudCollection(tx,id)));
  const resolveShare=async result=>{
    const digest=createHash('sha256').update(new URL(result.body.url).hash.slice(3)).digest('hex');
    return (await target.app.db.execute(sql`select edenforge.resolve_collection_share_with_privacy(${digest}) as result`)).rows[0].result;
  };
  assert.ok(await resolveShare(active));
  assert.equal(await resolveShare(revoked),null);
  assert.equal(await resolveShare(expired),null);
  const restoredCounts=await target.admin.db.execute(sql`select
    (select count(*)::int from edenforge.teams) as teams,
    (select count(*)::int from edenforge.team_deletions) as team_deletions,
    (select count(*)::int from edenforge.account_deletions) as account_deletions,
    (select count(*)::int from edenforge.team_receipts) as receipts,
    (select count(*)::int from edenforge.team_receipt_counts) as receipt_counts,
    (select count(*)::int from edenforge.collection_shares where revoked_at is null and (expires_at is null or expires_at > now())) as active_shares,
    (select count(*)::int from edenforge.collection_shares where revoked_at is not null) as revoked_shares,
    (select count(*)::int from edenforge.collection_shares where expires_at <= now()) as expired_shares`);
  assert.deepEqual(restoredCounts.rows[0],{teams:1,team_deletions:1,account_deletions:1,receipts:0,receipt_counts:0,active_shares:1,revoked_shares:1,expired_shares:1});
  const restoredGeneration=(await target.admin.db.execute(sql`select generation from edenforge.capability_probe_control`)).rows[0].generation;
  assert.notEqual(restoredGeneration,generation);
  await capability(target.admin.db).transaction(tx=>tx.execute(sql`update edenforge.cloud_team_control set state='ready'`));
  await assert.rejects(session(target.app.db,user,(tx,id)=>mutateTeams(tx,id,teamCommandSchema.parse({generation,commandId:issue(),operation:{kind:'create',name:'old generation'}}))));
  await purgeAccount(capability(target.admin.db),user);
  const counts=await target.admin.db.execute(sql`select count(*)::int as n from edenforge.account_deletions`);
  assert.equal(counts.rows[0].n,2);
  console.log(JSON.stringify({oldRestoreAuthenticArtifactsRejected:true,emptyTargetControlUnchanged:true,compatibleBackup:true,compatibleLedger:true,compatibleRestore:true,restoredRevision:restored.revision,postBackupRevisionExcluded:true,postBackupDeletesAndRevocationsPreserved:true,invalidLedgerFailsClosed:true,fencedSourceCannotReopen:true,oldGenerationRejected:true,compatiblePurge:true,restoredCounts:restoredCounts.rows[0],generationRotated:true}));
} finally {
  let fileFailed=false; try {rmSync(artifactDir,{recursive:true,force:true});} catch {fileFailed=true;}
  const closed=await Promise.allSettled(handles.map(h=>h.close()));
  const dropped=[];
  try {for(const name of names.reverse()) {try {await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);} catch {dropped.push(name);}}}
  finally {await root.close();}
  if(fileFailed || dropped.length || closed.some(x=>x.status==='rejected')) throw new Error('Temporary cleanup incomplete; inspect development database prefixes and temporary artifacts');
}
