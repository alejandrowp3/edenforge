import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdirSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {Pool} from '@neondatabase/serverless';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/neon-serverless/migrator';
import {openDatabase} from '../../src/server/db/connection.ts';
import {decryptBackup} from '../../src/server/db/recovery.ts';
import {installBarrier} from './install-barrier.mjs';
import {checkedProcess,isolatedEnvironment} from './cli-harness.mjs';

const owner=new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
const root=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
const suffix=randomBytes(6).toString('hex'),names=[],handles=[],children=[];
const key=randomBytes(32),dir=resolve('.playwright-cli/backup-transition-'+suffix);
mkdirSync(dir,{recursive:true});
async function create(label){
  const name='edenforge_cap_transition_'+label+'_'+suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`);names.push(name);
  const a=new URL(owner);a.pathname='/'+name;a.searchParams.set('application_name','cap-installer-'+suffix+'-'+label);
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=a.href;
  const admin=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');handles.push(admin);
  await migrate(admin.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});
  await admin.db.execute(sql`insert into edenforge.account_deletions(account_digest) values (${'1'.repeat(64)})`);
  const control=(await admin.db.execute(sql`select source_id,generation from edenforge.cloud_team_control`)).rows[0];
  return {name,address:a.href,admin,control};
}
async function observe(app,fragment){
  const until=performance.now()+30000;
  while(performance.now()<until){
    const r=await root.db.execute(sql`select exists(select 1 from pg_stat_activity where application_name=${app} and wait_event_type='Lock' and query ilike ${'%'+fragment+'%'}) as waiting`);
    if(r.rows[0].waiting)return;
    await wait(100);
  }
  throw Error('Expected lock wait was not observed: '+fragment);
}
function child(db,path,label,hold=false){
  const a=new URL(db.address);a.searchParams.set('application_name',label);
  const env={...isolatedEnvironment(a.href,key.toString('base64')),...(hold?{EDENFORGE_SPIKE_HOLD_PATH:path}:{})};
  const args=['--conditions=react-server',...(hold?['--import',pathToFileURL(resolve('experiments/recovery-capability/hold-backup-write.mjs')).href]:[]),'scripts/recovery.ts','backup',path];
  const p=spawn(process.execPath,args,{env,stdio:['ignore','pipe','pipe','ipc']});children.push(p);
  let output='';p.stdout.on('data',v=>output+=v);p.stderr.on('data',v=>output+=v);
  const done=new Promise((res,rej)=>{const timer=setTimeout(()=>{p.kill();rej(Error('CLI timeout'));},60000);p.once('error',()=>{clearTimeout(timer);rej(Error('CLI launch failed'));});p.once('exit',(code,signal)=>{clearTimeout(timer);res({code,signal,output});});});
  return {p,done};
}
function verifyArtifact(path,db){
  const artifact=decryptBackup(readFileSync(path,'utf8'),key);
  assert.equal(artifact.version,2);assert.equal(artifact.source,db.control.source_id);assert.equal(artifact.generation,db.control.generation);
  assert.equal(artifact.dump.account_deletions.length,1);
}
let lockClient,lockPool;
try{
  const snapshotDb=await create('snapshot');
  lockPool=new Pool({connectionString:snapshotDb.address,max:1});lockPool.on('error',()=>{});
  lockClient=await lockPool.connect();await lockClient.query('begin');await lockClient.query('lock table edenforge.collection_forms in access exclusive mode');
  const backupPath=resolve(dir,'snapshot-backup'),label='cap-backup-'+suffix;
  const old=child(snapshotDb,backupPath,label);
  await observe(label,'collection_forms');
  const began=performance.now();
  const install=installBarrier(snapshotDb.admin.db);
  await observe('cap-installer-'+suffix+'-snapshot','alter table');
  await lockClient.query('commit');lockClient.release();lockClient=undefined;
  const [result]=await Promise.all([old.done,install]);
  const lockMs=Math.round(performance.now()-began);
  assert.equal(result.code,0);assert.equal(result.signal,null);assert.match(result.output,/Encrypted Cloud-capable backup written/);
  verifyArtifact(backupPath,snapshotDb);
  const late=resolve(dir,'late');
  checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','backup',late],{env:isolatedEnvironment(snapshotDb.address,key.toString('base64')),timeout:60000},1,/maintenance capability required/);
  assert.equal(existsSync(late),false);
  const writeDb=await create('write'), heldPath=resolve(dir,'held-backup');
  const held=child(writeDb,heldPath,'cap-held-'+suffix,true);
  let timeoutId;
  try {await Promise.race([new Promise((res,rej)=>{held.p.once('message',m=>m?.event==='before-artifact-write'?res():rej(Error('Unexpected IPC event')));held.p.once('error',rej);}),held.done.then(r=>{const codes=[...new Set(r.output.match(/ERR_[A-Z_]+|SyntaxError|ReferenceError|TypeError/g)??[])];throw Error('CLI exited before artifact hold: status '+r.code+' categories '+codes.join(','));}),new Promise((_,rej)=>{timeoutId=setTimeout(()=>rej(Error('Artifact hold was not reached')),60000);})]);}
  finally {clearTimeout(timeoutId);}
  assert.equal(existsSync(heldPath),false);
  await installBarrier(writeDb.admin.db);
  held.p.send('release');const heldResult=await held.done;
  assert.equal(heldResult.code,0);assert.equal(heldResult.signal,null);assert.match(heldResult.output,/Encrypted Cloud-capable backup written/);
  verifyArtifact(heldPath,writeDb);
  console.log(JSON.stringify({snapshotLockObserved:true,installerWaitObserved:true,installerWaitMs:lockMs,oldSnapshotArtifactV2:true,postCommitBackupRejected:true,heldWriteBeforeCommit:true,oldArtifactWrittenAfterCommit:true,oldArtifactRetainedV2Identity:true}));
}finally{
  for(const p of children)if(p.exitCode===null)p.kill();
  if(lockClient){try{await lockClient.query('rollback');}catch{}lockClient.release();}
  await lockPool?.end();
  const closed=await Promise.allSettled(handles.map(h=>h.close()));let failed=false;
  try{for(const name of names.reverse())try{await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);}catch{failed=true;}}finally{await root.close();}
  try{rmSync(dir,{recursive:true,force:true});}catch{failed=true;}
  if(failed||closed.some(x=>x.status==='rejected'))throw Error('Temporary cleanup incomplete');
}
