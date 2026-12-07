import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/neon-serverless/migrator';
import {openDatabase} from '../../src/server/db/connection.ts';
import {installBarrier} from './install-barrier.mjs';
const owner=new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
const root=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
const name='edenforge_cap_installer_'+randomBytes(6).toString('hex');let created=false,db;
try{
  await root.db.execute(sql`create database ${sql.identifier(name)}`);created=true;
  owner.pathname='/'+name;process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=owner.href;
  db=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
  await migrate(db.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});
  await db.db.execute(sql`update edenforge.cloud_team_control set state='restore-blocked'`);
  await assert.rejects(installBarrier(db.db),/Experimental installation requires/);
  assert.equal((await db.db.execute(sql`select state from edenforge.cloud_team_control`)).rows[0].state,'restore-blocked');
  await db.db.execute(sql`update edenforge.cloud_team_control set state='disabled'`);
  await assert.rejects(installBarrier(db.db,{failAfterRename:true}),/synthetic installation rollback/);
  const [rollback]=(await db.db.execute(sql`select to_regclass('edenforge.cloud_team_control') is not null as original,to_regclass('edenforge.capability_probe_control') is null as no_backing`)).rows;
  assert.equal(rollback.original,true);assert.equal(rollback.no_backing,true);
  await installBarrier(db.db);
  const [result]=(await db.db.execute(sql`select has_table_privilege('edenforge_runtime','edenforge.cloud_team_control','SELECT') as runtime_select,exists(select 1 from pg_trigger where tgrelid='edenforge.capability_probe_control'::regclass and tgname='keep_source_fenced' and not tgisinternal) as trigger_kept`)).rows;
  assert.equal(result.runtime_select,true);assert.equal(result.trigger_kept,true);
  console.log(JSON.stringify({restoreBlockedInstallationRejected:true,installerRollback:true,atomicInstaller:true,runtimeSelectPreserved:true,fenceTriggerPreserved:true}));
}finally{
  const closed=await Promise.allSettled([db?.close()]);
  try{if(created)await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);}finally{await root.close();}
  if(closed.some(x=>x.status==='rejected'))throw Error('Temporary cleanup incomplete');
}
