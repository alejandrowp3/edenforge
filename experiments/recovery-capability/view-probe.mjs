import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {checkedProcess,isolatedEnvironment,verifyHarness} from './cli-harness.mjs';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/neon-serverless/migrator';
import { openDatabase } from '../../src/server/db/connection.ts';

const owner = new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
const runtime = new URL(process.env.EDENFORGE_TEST_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.pathname, '/' + process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(runtime.pathname, owner.pathname);
assert.equal(owner.hostname, process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.equal(runtime.hostname.replace('-pooler.', '.'), owner.hostname);
const root = openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
verifyHarness();
const name = 'edenforge_cap_view_' + randomBytes(6).toString('hex');
mkdirSync('.playwright-cli', {recursive:true});
const backup = resolve('.playwright-cli/capability-probe-' + randomBytes(6).toString('hex'));
let created = false, db, otherDb, runtimeDb;
try {
  await root.db.execute(sql`create database ${sql.identifier(name)}`);
  created = true;
  owner.pathname = '/' + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = owner.href;
  db = openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
  await migrate(db.db, {migrationsFolder:'drizzle', migrationsSchema:'edenforge_migrations'});
  await db.db.execute(sql`insert into edenforge.account_deletions (account_digest) values (${"0".repeat(64)})`);
  const source = await db.db.execute(sql`select source_id from edenforge.cloud_team_control`);
  const env = isolatedEnvironment(owner.href,randomBytes(32).toString('base64'));
  const runBackup = (status,pattern) => checkedProcess(process.execPath, ['--conditions=react-server','scripts/recovery.ts','backup',backup], {env,timeout:60000},status,pattern);
  runBackup(0,/Encrypted Cloud-capable backup written/);
  assert.ok(existsSync(backup));
  rmSync(backup);
  otherDb = openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
  let enteredSignal, releaseSignal;
  const enteredOld=new Promise(r=>enteredSignal=r), holdOld=new Promise(r=>releaseSignal=r);
  const inFlight=otherDb.db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock_shared(983042)`);
    enteredSignal(); await holdOld;
  });
  try {
    await enteredOld;
    const [attempt]=(await db.db.execute(sql`select pg_try_advisory_xact_lock(983042) as acquired`)).rows;
    assert.equal(attempt.acquired,false);
  } finally {releaseSignal(); await inFlight;}
  await assert.rejects(db.db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(983042)`);
    await tx.execute(sql`alter table edenforge.cloud_team_control rename to capability_probe_control`);
    throw new Error('synthetic installation rollback');
  }));
  assert.equal((await db.db.execute(sql`select to_regclass('edenforge.cloud_team_control') is not null as ok`)).rows[0].ok,true);
  await db.db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(983042)`);
    await tx.execute(sql`alter table edenforge.cloud_team_control rename to capability_probe_control`);
    await tx.execute(sql`create function edenforge.capability_probe_guard() returns boolean language plpgsql volatile as $$ begin if session_user <> 'edenforge_runtime' and coalesce(current_setting('edenforge.capability', true),'') <> 'v3' then raise exception 'maintenance capability required'; end if; return true; end $$`);
    await tx.execute(sql`create view edenforge.cloud_team_control with (security_barrier=true) as select * from edenforge.capability_probe_control where edenforge.capability_probe_guard()`);
    await tx.execute(sql`grant select on edenforge.cloud_team_control to edenforge_runtime`);
  });
  const tables=['collection_forms','identity_progress','collection_revisions','collection_shares','account_deletions','teams','team_deletions','team_receipts','team_receipt_counts','capability_probe_control'];
  const snapshot=async()=>{
    const values={};
    for(const table of tables) {
      const rows=await db.db.execute(sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) as content from edenforge.${sql.identifier(table)} t`);
      values[table]=rows.rows[0].content;
    }
    return values;
  };
  const before=await snapshot();
  const metadata=await db.db.execute(sql`select p.proname, p.prosecdef as security_definer,
    p.proconfig as settings, pg_get_userbyid(p.proowner)=current_user as owned_by_migration,
    has_function_privilege('edenforge_runtime',p.oid,'EXECUTE') as runtime_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='edenforge' and p.proname in ('legacy_account_guard','recovery_write_guard','keep_source_fenced','resolve_collection_share_with_privacy','resolve_collection_share','capability_probe_guard') order by p.proname`);
  const dependency=await db.db.execute(sql`select count(*)::int as n from pg_depend where refobjid='edenforge.capability_probe_control'::regclass`);
  const controlTrigger=await db.db.execute(sql`select count(*)::int as n from pg_trigger where tgrelid='edenforge.capability_probe_control'::regclass and tgname='keep_source_fenced' and not tgisinternal`);
  assert.equal(controlTrigger.rows[0].n,1);
  const blocked = runBackup(1,/maintenance capability required/);
  assert.equal(existsSync(backup), false);
  const ledger = checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','fence-ledger',backup,owner.hostname],{env,timeout:60000},1,/maintenance capability required/);
  assert.equal(existsSync(backup),false);
  const account = randomUUID();
  const purge = checkedProcess(process.execPath,['--conditions=react-server','scripts/database.ts','purge-account',account,owner.hostname,name],{env,timeout:60000},1,/Database purge-account failed/);
  const restore = checkedProcess(process.execPath,['--conditions=react-server','scripts/recovery.ts','restore',backup,backup,owner.hostname,name,source.rows[0].source_id],{env,timeout:60000},1,/maintenance capability required/);
  // Purge masks SQL errors. Exercise its unchanged implementation directly only as
  // a diagnostic, and require the database guard's specific exception in its cause chain.
  const {purgeAccount}=await import('../../src/server/db/account-lifecycle.ts');
  await assert.rejects(purgeAccount(db.db,account), error=>{
    let cause=error; while(cause) {if(String(cause.message).includes('maintenance capability required')) return true; cause=cause.cause;}
    return false;
  });
  const marker = await db.db.execute(sql`select count(*)::int as n from edenforge.account_deletions`);
  const state = await db.db.execute(sql`select state from edenforge.capability_probe_control`);
  assert.notEqual(purge.status, 0);
  assert.notEqual(restore.status, 0);
  assert.equal(marker.rows[0].n, 1);
  assert.equal(state.rows[0].state, 'disabled');
  assert.deepEqual(await snapshot(),before);
  const allowed = await db.db.transaction(async tx => {
    await tx.execute(sql`select set_config('edenforge.capability','v3',true)`);
    return tx.execute(sql`select count(*)::int as n from edenforge.cloud_team_control`);
  });
  assert.equal(allowed.rows[0].n, 1);
  await assert.rejects(db.db.execute(sql`select * from edenforge.cloud_team_control`));
  await assert.rejects(db.db.transaction(async tx => {
    await tx.execute(sql`select set_config('edenforge.capability','incorrect',true)`);
    await tx.execute(sql`select * from edenforge.cloud_team_control`);
  }));
  await assert.rejects(db.db.transaction(async tx => {
    await tx.execute(sql`select set_config('edenforge.capability','v3',true)`);
    await tx.execute(sql`select * from edenforge.cloud_team_control`);
    throw new Error('synthetic rollback');
  }));
  await assert.rejects(db.db.execute(sql`select * from edenforge.cloud_team_control`));
  let signal, release;
  const entered = new Promise(r=>signal=r), hold = new Promise(r=>release=r);
  const concurrent = db.db.transaction(async tx=>{
    await tx.execute(sql`select set_config('edenforge.capability','v3',true)`);
    await tx.execute(sql`select * from edenforge.cloud_team_control`);
    signal(); await hold;
  });
  try { await entered; await assert.rejects(otherDb.db.execute(sql`select * from edenforge.cloud_team_control`)); }
  finally { release(); await concurrent; }
  runtime.pathname = '/' + name;
  process.env.EDENFORGE_TEST_DATABASE_URL = runtime.href;
  runtimeDb = openDatabase('EDENFORGE_TEST_DATABASE_URL');
  const runtimeRead = await runtimeDb.db.execute(sql`select count(*)::int as n from edenforge.cloud_team_control`);
  const privileges = await runtimeDb.db.execute(sql`select
    has_table_privilege(current_user,'edenforge.capability_probe_control','SELECT') as direct_select,
    has_table_privilege(current_user,'edenforge.capability_probe_control','UPDATE') as direct_update,
    has_table_privilege(current_user,'edenforge.cloud_team_control','UPDATE') as view_update`);
  assert.equal(privileges.rows[0].direct_update, false);
  assert.equal(privileges.rows[0].view_update, false);
  let forgedWriteBlocked = false;
  try { await runtimeDb.db.transaction(async tx => {
    await tx.execute(sql`select set_config('edenforge.capability','v3',true)`);
    await tx.execute(sql`update edenforge.cloud_team_control set state='fenced'`);
  }); } catch { forgedWriteBlocked = true; }
  assert.equal(runtimeRead.rows[0].n, 1);
  assert.equal(forgedWriteBlocked, true);
  console.log(JSON.stringify({v2BackupOnV2:'PASS',v2BackupOnView:'BLOCKED_BEFORE_ARTIFACT',v2LedgerBlocked:ledger.status !== 0,sourceState:state.rows[0].state,v2PurgeBlocked:purge.status !== 0,markersUnchanged:true,canonicalTablesUnchanged:true,v2RestoreBlocked:restore.status !== 0,ownerWithTransactionCapabilityCanRead:true,missingWrongRollbackAndConcurrentSessionBlocked:true,runtimeRead:runtimeRead.rows[0].n,runtimePrivileges:privileges.rows[0],forgedRuntimeWriteBlocked:forgedWriteBlocked,controlTriggerPresent:true,controlOidDependencyCount:dependency.rows[0].n,functions:metadata.rows}));
} finally {
  let fileFailed=false; try {rmSync(backup,{force:true});} catch {fileFailed=true;}
  const closed=await Promise.allSettled([runtimeDb?.close(),otherDb?.close(),db?.close()]);
  try { if (created) await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`); }
  finally { await root.close(); }
  if(fileFailed || closed.some(x=>x.status==='rejected')) throw new Error('Temporary cleanup incomplete; inspect development database prefixes and temporary artifacts');
}
