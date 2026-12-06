// Experimental only: no Team Share data or production migration is implemented.
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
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
async function create(label) {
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
  await admin.db.execute(sql`alter table edenforge.cloud_team_control rename to capability_probe_control`);
  await admin.db.execute(sql`create function edenforge.capability_probe_guard() returns boolean language plpgsql volatile as $$ begin if session_user <> 'edenforge_runtime' and coalesce(current_setting('edenforge.capability', true),'') <> 'v3' then raise exception 'maintenance capability required'; end if; return true; end $$`);
  await admin.db.execute(sql`create view edenforge.cloud_team_control with (security_barrier=true) as select * from edenforge.capability_probe_control where edenforge.capability_probe_guard()`);
  await admin.db.execute(sql`grant select on edenforge.cloud_team_control to edenforge_runtime`);
  return {name,admin,app,endpoint:a.href,sourceId:source_id};
}
try {
  const source=await create('source'), target=await create('target');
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
  await session(source.app.db,user,(tx,id)=>manageShare(tx,id,{action:'revoke',id:revoked.body.id},'http://localhost:3000'));
  await capability(source.admin.db).transaction(async tx=>{
    await tx.execute(sql`update edenforge.collection_shares set created_at=now()-interval '2 days', expires_at=now()-interval '1 day' where id=${expired.body.id}`);
  });
  const [{generation}] = (await source.admin.db.execute(sql`update edenforge.capability_probe_control set state='ready' returning generation`)).rows;
  const issue=()=>{const h=Date.now().toString(16).padStart(12,'0');return h.slice(0,8)+'-'+h.slice(8)+'-7'+randomUUID().slice(15)};
  const send=operation=>session(source.app.db,user,(tx,id)=>mutateTeams(tx,id,teamCommandSchema.parse({generation,commandId:issue(),operation})));
  const team=await send({kind:'create',name:'Synthetic retained team'});
  const deletedTeam=await send({kind:'create',name:'Synthetic deleted team'});
  await send({kind:'delete',teamId:deletedTeam.teams[0].teamId,revision:1});
  assert.ok(team.teams[0].teamId);
  await purgeAccount(capability(source.admin.db),'synthetic-deleted-account');
  const backup=await backupCloudDatabase(capability(source.admin.db),key,source.endpoint);
  const ledger=await fenceAndExportCloudLedger(capability(source.admin.db),key,source.endpoint);
  const backupPath=resolve(artifactDir,'backup'), ledgerPath=resolve(artifactDir,'ledger');
  writeFileSync(backupPath,backup,{mode:0o600}); writeFileSync(ledgerPath,ledger,{mode:0o600});
  const before=(await target.admin.db.execute(sql`select row_to_json(t) as control from edenforge.capability_probe_control t`)).rows[0];
  const oldRestore=spawnSync(process.execPath,['--conditions=react-server','scripts/recovery.ts','restore',backupPath,ledgerPath,owner.hostname,target.name,target.sourceId],{
    env:{...process.env,EDENFORGE_MIGRATION_DATABASE_URL:target.endpoint,EDENFORGE_BACKUP_KEY:key.toString('base64')},stdio:'ignore',timeout:60000,
  });
  assert.notEqual(oldRestore.status,0);
  const after=(await target.admin.db.execute(sql`select row_to_json(t) as control from edenforge.capability_probe_control t`)).rows[0];
  assert.deepEqual(after,before);
  const targetBefore=(await target.admin.db.execute(sql`select (select count(*)::int from edenforge.collection_revisions) as collections,(select count(*)::int from edenforge.teams) as teams,(select count(*)::int from edenforge.account_deletions) as deletions`)).rows[0];
  assert.deepEqual(targetBefore,{collections:0,teams:0,deletions:0});
  await restoreCloudDatabase(capability(target.admin.db),{database:target.name,sourceId:target.sourceId},async()=>({encrypted:backup,signed:ledger}),key);
  const restored=await session(target.app.db,user,(tx,id)=>readCloudCollection(tx,id));
  assert.equal(restored.revision,1);
  const restoredCounts=await target.admin.db.execute(sql`select
    (select count(*)::int from edenforge.teams) as teams,
    (select count(*)::int from edenforge.team_deletions) as team_deletions,
    (select count(*)::int from edenforge.account_deletions) as account_deletions,
    (select count(*)::int from edenforge.team_receipts) as receipts,
    (select count(*)::int from edenforge.collection_shares where revoked_at is null and (expires_at is null or expires_at > now())) as active_shares,
    (select count(*)::int from edenforge.collection_shares where revoked_at is not null) as revoked_shares,
    (select count(*)::int from edenforge.collection_shares where expires_at <= now()) as expired_shares`);
  assert.deepEqual(restoredCounts.rows[0],{teams:1,team_deletions:1,account_deletions:1,receipts:0,active_shares:1,revoked_shares:1,expired_shares:1});
  const restoredGeneration=(await target.admin.db.execute(sql`select generation from edenforge.capability_probe_control`)).rows[0].generation;
  assert.notEqual(restoredGeneration,generation);
  await purgeAccount(capability(target.admin.db),user);
  const counts=await target.admin.db.execute(sql`select count(*)::int as n from edenforge.account_deletions`);
  assert.equal(counts.rows[0].n,2);
  console.log(JSON.stringify({oldRestoreAuthenticArtifactsRejected:true,emptyTargetControlUnchanged:true,compatibleBackup:true,compatibleLedger:true,compatibleRestore:true,restoredRevision:restored.revision,compatiblePurge:true,restoredCounts:restoredCounts.rows[0],generationRotated:true}));
} finally {
  rmSync(artifactDir,{recursive:true,force:true});
  for(const h of handles) await h.close();
  for(const name of names.reverse()) await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);
  await root.close();
}
