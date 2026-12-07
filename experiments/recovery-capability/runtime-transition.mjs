// Adapts runtime-checkpoint.mjs to a controlled installer/HTTP-write race.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {Pool} from '@neondatabase/serverless';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/neon-serverless/migrator';
import {openDatabase} from '../../src/server/db/connection.ts';
import {seedCatalog} from '../../src/server/db/catalog.ts';
import {installBarrier} from './install-barrier.mjs';

const owner=new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL),runtime=new URL(process.env.EDENFORGE_TEST_DATABASE_URL),auth=new URL(process.env.EDENFORGE_TEST_AUTH_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(runtime.pathname,owner.pathname);assert.equal(runtime.hostname.replace('-pooler.','.'),owner.hostname);
assert.equal(auth.hostname.replace('.neonauth.','.'),owner.hostname);assert.ok(auth.pathname.startsWith(owner.pathname+'/'));
const checkout=resolve(process.env.EDENFORGE_SPIKE_RUNTIME_CHECKOUT??'');
const version=spawnSync('git',['rev-parse','HEAD'],{cwd:checkout,encoding:'utf8'});
assert.equal(version.status,0);assert.equal(version.stdout.trim(),'2c00177f60d0919880f85a35e2b54f12ee7298b4');
const root=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL'),suffix=randomBytes(6).toString('hex');
const dbName='edenforge_cap_transition_http_'+suffix, appName='cap-http-runtime-'+suffix,installerName='cap-http-installer-'+suffix;
const accountName='EdenForge checkpoint '+suffix,email='checkpoint-'+randomUUID()+'@example.com';
const origin='http://localhost:3341';let created=false,admin,blockPool,block,server,account;
async function observe(label,fragment){
  const deadline=performance.now()+30000;
  while(performance.now()<deadline){const rows=await root.db.execute(sql`select exists(select 1 from pg_stat_activity where application_name=${label} and wait_event_type='Lock' and query ilike ${'%'+fragment+'%'}) as waiting`);if(rows.rows[0].waiting)return;await wait(100);}
  throw Error('Expected lock wait was not observed: '+fragment);
}
try{
  const signup=await fetch(auth.href.replace(/\/$/,'')+'/sign-up/email',{method:'POST',headers:{Origin:auth.origin,'Content-Type':'application/json'},body:JSON.stringify({name:accountName,email,password:randomBytes(24).toString('hex')})});
  assert.equal(signup.status,200);account=(await signup.json()).user.id;
  const cookie=signup.headers.getSetCookie().find(x=>/\.session_token=/.test(x))?.split(';')[0];assert.ok(cookie);
  await root.db.execute(sql`create database ${sql.identifier(dbName)}`);created=true;
  const a=new URL(owner),r=new URL(runtime);a.pathname='/'+dbName;r.pathname='/'+dbName;
  a.searchParams.set('application_name',installerName);r.searchParams.set('application_name',appName);
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=a.href;admin=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
  await migrate(admin.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});await seedCatalog(admin.db);
  const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,
    EDENFORGE_DATABASE_URL:r.href,NEON_AUTH_BASE_URL:auth.href,NEON_AUTH_COOKIE_SECRET:randomBytes(32).toString('hex'),NEON_AUTH_APP_ORIGIN:origin};
  server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--webpack','--hostname','localhost','--port','3341'],{cwd:checkout,env,stdio:'ignore'});
  let ready=false;for(let i=0;i<80;i++){if(server.exitCode!==null)throw Error('Runtime exited before ready');try{await fetch(origin+'/api/auth/session',{signal:AbortSignal.timeout(2500)});ready=true;break;}catch{await wait(250);}}assert.equal(ready,true);
  const headers={Cookie:cookie,'X-EdenForge-Account':account,Origin:origin,'Content-Type':'application/json'};
  const post=body=>fetch(origin+'/api/collection',{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  const initial=await post({mutationId:randomUUID(),revision:0,operation:{kind:'patch',patch:{forms:{aldo:{owned:true}},points:{aldo:7}}}});assert.equal(initial.status,200);
  blockPool=new Pool({connectionString:a.href,max:1});blockPool.on('error',()=>{});block=await blockPool.connect();
  await block.query('begin');await block.query('select * from edenforge.cloud_team_control');
  const start=performance.now(),install=installBarrier(admin.db).then(()=>({ok:true}),error=>({ok:false,error}));
  await observe(installerName,'alter table');
  const pending=post({mutationId:randomUUID(),revision:1,operation:{kind:'patch',patch:{forms:{},points:{aldo:8}}}});
  await observe(appName,'pg_advisory_xact_lock');
  await block.query('commit');block.release();block=undefined;
  const [installed,saved]=await Promise.all([install,pending]);assert.equal(installed.ok,true);assert.equal(saved.status,200);
  const response=await fetch(origin+'/api/collection',{headers});assert.equal(response.status,200);
  const body=await response.json();assert.equal(body.revision,2);assert.equal(body.collection.points.aldo,8);
  console.log(JSON.stringify({approvedRuntimeSha:version.stdout.trim(),realDevelopmentAuth:true,installerLockWaitObserved:true,httpRuntimeWriteWaitObserved:true,installCommittedThenHttpWriteSucceeded:true,revision:body.revision,installerWaitMs:Math.round(performance.now()-start)}));
}finally{
  if(server){if(process.platform==='win32')spawnSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore'});else server.kill();}
  if(block){try{await block.query('rollback');}catch{}block.release();}
  await blockPool?.end();const closed=await Promise.allSettled([admin?.close()]);let failed=false;
  if(created)try{await root.db.execute(sql`drop database ${sql.identifier(dbName)} with (force)`);}catch{failed=true;}
  if(account)try{await root.db.transaction(async tx=>{const rows=await tx.execute(sql`delete from neon_auth."user" where id=${account} and name=${accountName} and email=${email} returning id`);if(rows.rows.length!==1)throw Error('Synthetic Auth cleanup mismatch');});}catch{failed=true;}
  await root.close();if(failed||closed.some(x=>x.status==='rejected'))throw Error('Temporary cleanup incomplete');
}
