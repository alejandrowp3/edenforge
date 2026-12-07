import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,rmSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {Pool} from '@neondatabase/serverless';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/neon-serverless/migrator';
import {openDatabase} from '../../src/server/db/connection.ts';
import {seedCatalog} from '../../src/server/db/catalog.ts';
import {withCollectionSession} from '../../src/server/db/collection.ts';
import {mutateCloudCollection,readCloudCollection} from '../../src/server/db/cloud.ts';
import {backupCloudDatabase} from '../../src/server/db/team-recovery.ts';
import {decryptBackup} from '../../src/server/db/recovery.ts';
import {installBarrier} from './install-barrier.mjs';
import {isolatedEnvironment} from './cli-harness.mjs';

const owner=new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL),runtime=new URL(process.env.EDENFORGE_TEST_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(runtime.pathname,owner.pathname);assert.equal(runtime.hostname.replace('-pooler.','.'),owner.hostname);
const root=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
const suffix=randomBytes(6).toString('hex'),names=[],handles=[],children=[],pools=[],clients=[];
const key=randomBytes(32).toString('base64'),dir=resolve('.playwright-cli/mutation-transition-'+suffix);mkdirSync(dir,{recursive:true});
const user='synthetic-transition';
const session=(db,fn)=>withCollectionSession(async()=>({user:{id:user}}),fn,db);
async function create(label){
 const name='edenforge_cap_transition_'+label+'_'+suffix;
 await root.db.execute(sql`create database ${sql.identifier(name)}`);names.push(name);
 const a=new URL(owner),r=new URL(runtime);a.pathname='/'+name;r.pathname='/'+name;
 a.searchParams.set('application_name','cap-install-'+label+'-'+suffix);
 r.searchParams.set('application_name','cap-runtime-'+label+'-'+suffix);
 process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=a.href;process.env.EDENFORGE_TEST_DATABASE_URL=r.href;
 const admin=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL'),app=openDatabase('EDENFORGE_TEST_DATABASE_URL');handles.push(admin,app);
 await migrate(admin.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});await seedCatalog(admin.db);
 await session(app.db,(tx,id)=>mutateCloudCollection(tx,id,{revision:0,mutationId:randomUUID(),operation:{kind:'patch',patch:{forms:{aldo:{owned:true}},points:{aldo:7}}}}));
 return {name,admin,app,address:a.href,label};
}
async function blocker(db){const pool=new Pool({connectionString:db.address,max:1});pool.on('error',()=>{});pools.push(pool);const c=await pool.connect();clients.push(c);await c.query('begin');return c;}
async function observe(label,fragment){
 const until=performance.now()+30000;
 while(performance.now()<until){const row=(await root.db.execute(sql`select exists(select 1 from pg_stat_activity where application_name=${label} and wait_event_type='Lock' and query ilike ${'%'+fragment+'%'}) as waiting`)).rows[0];if(row.waiting)return;await wait(100);}
 throw Error('Expected lock wait not observed: '+fragment);
}
function cli(db,label,args){
 const address=new URL(db.address);address.searchParams.set('application_name',label);
 const p=spawn(process.execPath,['--conditions=react-server',...args],{env:isolatedEnvironment(address.href,key),stdio:['ignore','pipe','pipe']});children.push(p);
 let text='';p.stdout.on('data',x=>text+=x);p.stderr.on('data',x=>text+=x);
 return new Promise((res,rej)=>{const timer=setTimeout(()=>{p.kill();rej(Error('CLI timeout'));},60000);p.once('error',()=>{clearTimeout(timer);rej(Error('CLI failed to launch'));});p.once('exit',(code,signal)=>{clearTimeout(timer);res({code,signal,text});});});
}
function result(p){return p.then(()=>({ok:true}),e=>({ok:false,error:e}));}
let blocked;
try{
 // An old purge holding the shared fence must finish before installation commits.
 const first=await create('purge_first');blocked=await blocker(first);
 await blocked.query('select pg_advisory_xact_lock(hashtextextended($1,983041))',[user]);
 const purgeLabel='cap-purge-first-'+suffix;
 const purge=cli(first,purgeLabel,['scripts/database.ts','purge-account',user,owner.hostname,first.name]);
 await observe(purgeLabel,'pg_advisory_xact_lock');
 const start=performance.now(),install=result(installBarrier(first.admin.db));
 await observe('cap-install-purge_first-'+suffix,'pg_advisory_xact_lock');
 await blocked.query('commit');blocked.release();clients.splice(clients.indexOf(blocked),1);blocked=undefined;
 const [p1,i1]=await Promise.all([purge,install]);assert.equal(p1.code,0);assert.equal(p1.signal,null);assert.equal(i1.ok,true);
 assert.equal((await first.admin.db.execute(sql`select count(*)::int as n from edenforge.account_deletions`)).rows[0].n,1);
 assert.equal((await first.admin.db.execute(sql`select count(*)::int as n from edenforge.collection_forms where user_id=${user}`)).rows[0].n,0);
 const firstWait=Math.round(performance.now()-start);
 // Installation holding exclusive fence wins over later v2 tools; runtime write proceeds afterwards.
 const second=await create('install_first');blocked=await blocker(second);
 await blocked.query('select * from edenforge.cloud_team_control');
 const started=performance.now(),install2=result(installBarrier(second.admin.db));
 await observe('cap-install-install_first-'+suffix,'alter table');
 const laterPurgeLabel='cap-purge-later-'+suffix,ledgerLabel='cap-ledger-later-'+suffix,ledger=resolve(dir,'ledger');
 const p2=cli(second,laterPurgeLabel,['scripts/database.ts','purge-account',user,owner.hostname,second.name]);
 const f2=cli(second,ledgerLabel,['scripts/recovery.ts','fence-ledger',ledger,owner.hostname]);
 await observe(laterPurgeLabel,'pg_advisory_xact_lock');await observe(ledgerLabel,'pg_advisory_xact_lock');
 const cancelLabel='cap-purge-cancel-'+suffix;
 const cancelPurge=cli(second,cancelLabel,['scripts/database.ts','purge-account',user,owner.hostname,second.name]);
 await observe(cancelLabel,'pg_advisory_xact_lock');
 const [waiting]=(await root.db.execute(sql`select pid from pg_stat_activity where application_name=${cancelLabel} and wait_event_type='Lock'`)).rows;
 assert.ok(waiting?.pid);assert.equal((await root.db.execute(sql`select pg_cancel_backend(${waiting.pid}) as cancelled`)).rows[0].cancelled,true);
 const cancelled=await cancelPurge;assert.equal(cancelled.code,1);assert.equal(cancelled.signal,null);assert.match(cancelled.text,/Database purge-account failed/);
 const compatibleUrl=new URL(second.address);compatibleUrl.searchParams.set('application_name','cap-compatible-'+suffix);
 process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=compatibleUrl.href;
 const compatibleDb=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');handles.push(compatibleDb);
 const adapter=new Proxy(compatibleDb.db,{get(target,prop,receiver){
   if(prop!=='transaction')return Reflect.get(target,prop,receiver);
   return(fn,options)=>target.transaction(async tx=>{await tx.execute(sql`select set_config('edenforge.capability','v3',true)`);return fn(tx);},options);
 }});
 const compatible=backupCloudDatabase(adapter,Buffer.from(key,'base64'),second.address).then(value=>({ok:true,value}),error=>({ok:false,error}));
 await observe('cap-compatible-'+suffix,'cloud_team_control');
 const write=result(session(second.app.db,(tx,id)=>mutateCloudCollection(tx,id,{revision:1,mutationId:randomUUID(),operation:{kind:'patch',patch:{forms:{},points:{aldo:8}}}})));
 await observe('cap-runtime-install_first-'+suffix,'pg_advisory_xact_lock');
 await blocked.query('commit');blocked.release();clients.splice(clients.indexOf(blocked),1);blocked=undefined;
 const [i2,purge2,fence2,write2,backup2]=await Promise.all([install2,p2,f2,write,compatible]);
 assert.equal(i2.ok,true);assert.equal(purge2.code,1);assert.equal(purge2.signal,null);assert.match(purge2.text,/Database purge-account failed/);
 assert.equal(fence2.code,1);assert.equal(fence2.signal,null);assert.match(fence2.text,/maintenance capability required/);assert.equal(existsSync(ledger),false);
 assert.equal(write2.ok,true);
 assert.equal(backup2.ok,true);assert.equal(decryptBackup(backup2.value,Buffer.from(key,'base64')).version,2);
 const current=await session(second.app.db,(tx,id)=>readCloudCollection(tx,id));assert.equal(current.revision,2);assert.equal(current.collection.points.aldo,8);
 assert.equal((await second.admin.db.execute(sql`select count(*)::int as n from edenforge.account_deletions`)).rows[0].n,0);
 const secondWait=Math.round(performance.now()-started);
 // A v2 fence which wins first retires the source; installation must refuse it.
 const third=await create('fence_first');blocked=await blocker(third);
 await blocked.query('lock table edenforge.collection_shares in access exclusive mode');
 const f3label='cap-fence-first-'+suffix,ledger3=resolve(dir,'ledger3');
 const f3=cli(third,f3label,['scripts/recovery.ts','fence-ledger',ledger3,owner.hostname]);
 await observe(f3label,'collection_shares');
 const begun=performance.now(),install3=result(installBarrier(third.admin.db));
 await observe('cap-install-fence_first-'+suffix,'pg_advisory_xact_lock');
 await blocked.query('commit');blocked.release();clients.splice(clients.indexOf(blocked),1);blocked=undefined;
 const [fence3,i3]=await Promise.all([f3,install3]);
 assert.equal(fence3.code,0);assert.equal(fence3.signal,null);assert.match(fence3.text,/Source fenced/);
 assert.equal(i3.ok,false);assert.match(String(i3.error.message),/Experimental installation requires/);
 assert.equal((await third.admin.db.execute(sql`select state from edenforge.cloud_team_control`)).rows[0].state,'fenced');
 const thirdWait=Math.round(performance.now()-begun);
 // Hold an actual runtime-role transaction after the existing shared fence is acquired.
 const fourth=await create('runtime_first');let signal,release;
 const entered=new Promise(r=>signal=r),hold=new Promise(r=>release=r);
 const runtimeFirst=result(session(fourth.app.db,async(tx,id)=>{
   signal();await hold;
   return mutateCloudCollection(tx,id,{revision:1,mutationId:randomUUID(),operation:{kind:'patch',patch:{forms:{},points:{aldo:9}}}});
 }));
 await entered;
 const begin4=performance.now(),install4=result(installBarrier(fourth.admin.db));
 try{await observe('cap-install-runtime_first-'+suffix,'pg_advisory_xact_lock');}finally{release();}
 const [write4,i4]=await Promise.all([runtimeFirst,install4]);
 assert.equal(write4.ok,true);assert.equal(i4.ok,true);
 const read4=await session(fourth.app.db,(tx,id)=>readCloudCollection(tx,id));
 assert.equal(read4.revision,2);assert.equal(read4.collection.points.aldo,9);
 console.log(JSON.stringify({purgeFirstCommittedBeforeInstall:true,purgeFirstElapsedMs:firstWait,installerFirstRejectedV2PurgeAndLedger:true,cancelledPurgeNoPartialWrites:true,runtimeWriteAfterInstall:true,compatibleV2AdapterWaitedAndCompleted:true,installerFirstElapsedMs:secondWait,fenceFirstRetiredSourceAndRejectedInstall:true,fenceFirstElapsedMs:thirdWait,runtimeFirstCommittedBeforeInstall:true,runtimeFirstElapsedMs:Math.round(performance.now()-begin4)}));
}finally{
 for(const p of children)if(p.exitCode===null)p.kill();
 for(const c of clients){try{await c.query('rollback');}catch{}try{c.release();}catch{}}
 await Promise.allSettled(pools.map(p=>p.end()));
 const closed=await Promise.allSettled(handles.map(h=>h.close()));let failed=false;
 try{for(const name of names.reverse())try{await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);}catch{failed=true;}}finally{await root.close();}
 try{rmSync(dir,{recursive:true,force:true});}catch{failed=true;}
 if(failed||closed.some(x=>x.status==='rejected'))throw Error('Temporary cleanup incomplete');
}
