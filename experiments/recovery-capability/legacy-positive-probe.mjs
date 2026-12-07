// Real v2 CLI positive controls against disposable development databases only.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/neon-serverless/migrator';
import {openDatabase} from '../../src/server/db/connection.ts';
import {seedCatalog} from '../../src/server/db/catalog.ts';
import {withCollectionSession} from '../../src/server/db/collection.ts';
import {mutateCloudCollection,readCloudCollection} from '../../src/server/db/cloud.ts';
import {checkedProcess,isolatedEnvironment} from './cli-harness.mjs';
import {installBarrier} from './install-barrier.mjs';

const owner=new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
const runtime=new URL(process.env.EDENFORGE_TEST_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(runtime.pathname,owner.pathname);
assert.equal(runtime.hostname.replace('-pooler.','.'),owner.hostname);
const root=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
const suffix=randomBytes(6).toString('hex'), names=[], handles=[];
const key=randomBytes(32).toString('base64');
const dir=resolve('.playwright-cli/legacy-positive-'+suffix);
mkdirSync(dir,{recursive:true});
const backup=resolve(dir,'backup'), ledger=resolve(dir,'ledger');
const session=(db,user,callback)=>withCollectionSession(async()=>({user:{id:user}}),callback,db);
async function create(label){
  const name='edenforge_cap_positive_'+label+'_'+suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`); names.push(name);
  const a=new URL(owner),r=new URL(runtime);a.pathname='/'+name;r.pathname='/'+name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=a.href;process.env.EDENFORGE_TEST_DATABASE_URL=r.href;
  const admin=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL'),app=openDatabase('EDENFORGE_TEST_DATABASE_URL');
  handles.push(admin,app);
  await migrate(admin.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});
  await seedCatalog(admin.db);
  const sourceId=(await admin.db.execute(sql`select source_id from edenforge.cloud_team_control`)).rows[0].source_id;
  return {name,admin,app,address:a.href,sourceId};
}
function cli(args,endpoint,pattern){
  checkedProcess(process.execPath,['--conditions=react-server',...args],{env:isolatedEnvironment(endpoint,key),timeout:60000},0,pattern);
}
try {
  const source=await create('source'),target=await create('target');
  const user='synthetic-legacy-positive';
  const saved=await session(source.app.db,user,(tx,id)=>mutateCloudCollection(tx,id,{revision:0,mutationId:randomUUID(),operation:{kind:'patch',patch:{forms:{aldo:{owned:true}},points:{aldo:7}}}}));
  assert.equal(saved.snapshot.revision,1);
  cli(['scripts/recovery.ts','backup',backup],source.address,/Encrypted Cloud-capable backup written/);
  cli(['scripts/recovery.ts','fence-ledger',ledger,owner.hostname],source.address,/Source fenced/);
  await assert.rejects(installBarrier(source.admin.db),/Experimental installation requires/);
  assert.equal((await source.admin.db.execute(sql`select state from edenforge.cloud_team_control`)).rows[0].state,'fenced');
  cli(['scripts/recovery.ts','restore',backup,ledger,owner.hostname,target.name,target.sourceId],target.address,/Restored with a verified recovery fence/);
  const restored=await session(target.app.db,user,(tx,id)=>readCloudCollection(tx,id));
  assert.equal(restored.revision,1); assert.equal(restored.collection.points.aldo,7);
  cli(['scripts/database.ts','purge-account',user,owner.hostname,target.name],target.address,/Application data purged/);
  await assert.rejects(session(target.app.db,user,(tx,id)=>readCloudCollection(tx,id)));
  console.log(JSON.stringify({legacyBackup:true,legacyFenceLedger:true,fencedInstallationRejected:true,legacyRestore:true,legacyPurge:true,restoredRevision:1,syntheticCollection:true}));
} finally {
  let fileFailed=false; try{rmSync(dir,{recursive:true,force:true});}catch{fileFailed=true;}
  const closed=await Promise.allSettled(handles.map(h=>h.close()));let failed=false;
  try{for(const name of names.reverse())try{await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);}catch{failed=true;}}
  finally{await root.close();}
  if(fileFailed||failed||closed.some(x=>x.status==='rejected'))throw new Error('Temporary cleanup incomplete; inspect development prefixes and temporary artifacts');
}
