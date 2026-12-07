import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdirSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/neon-serverless/migrator';
import {openDatabase} from '../../src/server/db/connection.ts';
import {installBarrier} from './install-barrier.mjs';
import {checkedProcess,isolatedEnvironment} from './cli-harness.mjs';

const owner=new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
const root=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
const suffix=randomBytes(6).toString('hex'),names=[],handles=[],key=randomBytes(32).toString('base64');
const dir=resolve('.playwright-cli/restore-transition-'+suffix);mkdirSync(dir,{recursive:true});
async function create(label){
  const name='edenforge_cap_transition_'+label+'_'+suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`);names.push(name);
  const a=new URL(owner);a.pathname='/'+name;process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=a.href;
  const admin=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');handles.push(admin);
  await migrate(admin.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});
  const control=(await admin.db.execute(sql`select source_id,generation from edenforge.cloud_team_control`)).rows[0];
  return {name,address:a.href,admin,control};
}
let child;
try{
  const source=await create('restore_source'),target=await create('restore_target');
  const tables=['collection_forms','identity_progress','collection_revisions','collection_shares','account_deletions','teams','team_deletions','team_receipts','team_receipt_counts'];
  const snapshot=async()=>{const result={};for(const table of tables)result[table]=(await target.admin.db.execute(sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) as content from edenforge.${sql.identifier(table)} t`)).rows[0].content;return result;};
  const initial=await snapshot();
  await source.admin.db.execute(sql`insert into edenforge.account_deletions(account_digest) values (${'2'.repeat(64)})`);
  const backup=resolve(dir,'backup'),ledger=resolve(dir,'ledger');
  checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','backup',backup],{env:isolatedEnvironment(source.address,key),timeout:60000},0,/Encrypted Cloud-capable backup written/);
  checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','fence-ledger',ledger,owner.hostname],{env:isolatedEnvironment(source.address,key),timeout:60000},0,/Source fenced/);
  const env={...isolatedEnvironment(target.address,key),EDENFORGE_SPIKE_HOLD_READ_PATH:backup};
  child=spawn(process.execPath,['--conditions=react-server','--import',pathToFileURL(resolve('experiments/recovery-capability/hold-backup-write.mjs')).href,'scripts/recovery.ts','restore',backup,ledger,owner.hostname,target.name,target.control.source_id],{env,stdio:['ignore','pipe','pipe','ipc']});
  let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
  const done=new Promise((res,rej)=>{const timer=setTimeout(()=>{child.kill();rej(Error('Restore CLI timeout'));},60000);child.once('error',()=>{clearTimeout(timer);rej(Error('Restore CLI launch failure'));});child.once('exit',(code,signal)=>{clearTimeout(timer);res({code,signal});});});
  let timer;
  try{await Promise.race([new Promise((res,rej)=>child.once('message',m=>m?.event==='before-artifact-read'?res():rej(Error('Unexpected IPC event')))),done.then(()=>{throw Error('Restore exited before artifact read');}),new Promise((_,rej)=>{timer=setTimeout(()=>rej(Error('Artifact read barrier timeout')),60000);})]);}finally{clearTimeout(timer);}
  const before=(await target.admin.db.execute(sql`select state,generation from edenforge.cloud_team_control`)).rows[0];
  assert.equal(before.state,'restore-blocked');assert.equal(before.generation,target.control.generation);
  const start=performance.now();
  await assert.rejects(installBarrier(target.admin.db),/Experimental installation requires/);
  const waitMs=Math.round(performance.now()-start);
  assert.deepEqual((await target.admin.db.execute(sql`select state,generation from edenforge.cloud_team_control`)).rows[0],before);
  assert.deepEqual(await snapshot(),initial);
  assert.equal((await target.admin.db.execute(sql`select count(*)::int as n from edenforge.account_deletions`)).rows[0].n,0);
  child.send('release');const result=await done;
  assert.equal(result.code,0);assert.equal(result.signal,null);assert.match(output,/Restored with a verified recovery fence/);
  const final=(await target.admin.db.execute(sql`select state,generation from edenforge.cloud_team_control`)).rows[0];
  assert.equal(final.state,'disabled');assert.notEqual(final.generation,before.generation);
  assert.equal((await target.admin.db.execute(sql`select count(*)::int as n from edenforge.account_deletions where account_digest=${'2'.repeat(64)}`)).rows[0].n,1);
  console.log(JSON.stringify({oldRestoreFirstTransactionObserved:true,blockedStatePreservedDuringRejectedInstall:true,installerWaitMs:waitMs,oldRestoreCompletedBeforeAnyTransition:true,sourceTombstoneRestored:true,generationRotated:true}));
}finally{
  if(child && child.exitCode===null)child.kill();
  const closed=await Promise.allSettled(handles.map(h=>h.close()));let failed=false;
  try{for(const name of names.reverse())try{await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);}catch{failed=true;}}finally{await root.close();}
  try{rmSync(dir,{recursive:true,force:true});}catch{failed=true;}
  if(failed||closed.some(x=>x.status==='rejected'))throw Error('Temporary cleanup incomplete');
}
