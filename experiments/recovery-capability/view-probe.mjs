import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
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
  const source = await db.db.execute(sql`select source_id from edenforge.cloud_team_control`);
  const env = {...process.env, EDENFORGE_MIGRATION_DATABASE_URL:owner.href, EDENFORGE_BACKUP_KEY:randomBytes(32).toString('base64')};
  const runBackup = () => spawnSync(process.execPath, ['--conditions=react-server','scripts/recovery.ts','backup',backup], {env,stdio:'ignore',timeout:60000});
  const baseline = runBackup();
  assert.equal(baseline.status, 0);
  assert.ok(existsSync(backup));
  rmSync(backup);
  await db.db.execute(sql`alter table edenforge.cloud_team_control rename to capability_probe_control`);
  await db.db.execute(sql`create function edenforge.capability_probe_guard() returns boolean language plpgsql volatile as $$ begin if session_user <> 'edenforge_runtime' and coalesce(current_setting('edenforge.capability', true),'') <> 'v3' then raise exception 'maintenance capability required'; end if; return true; end $$`);
  await db.db.execute(sql`create view edenforge.cloud_team_control with (security_barrier=true) as select * from edenforge.capability_probe_control where edenforge.capability_probe_guard()`);
  await db.db.execute(sql`grant select on edenforge.cloud_team_control to edenforge_runtime`);
  const blocked = runBackup();
  assert.notEqual(blocked.status, 0);
  assert.equal(existsSync(backup), false);
  const ledger = spawnSync(process.execPath,['--conditions=react-server','scripts/recovery.ts','fence-ledger',backup,owner.hostname],{env,stdio:'ignore',timeout:60000});
  assert.notEqual(ledger.status,0);
  assert.equal(existsSync(backup),false);
  const account = randomUUID();
  const purge = spawnSync(process.execPath,['--conditions=react-server','scripts/database.ts','purge-account',account,owner.hostname,name],{env,stdio:'ignore',timeout:60000});
  const restore = spawnSync(process.execPath,['--conditions=react-server','scripts/recovery.ts','restore',backup,backup,owner.hostname,name,source.rows[0].source_id],{env,stdio:'ignore',timeout:60000});
  const marker = await db.db.execute(sql`select count(*)::int as n from edenforge.account_deletions`);
  const state = await db.db.execute(sql`select state from edenforge.capability_probe_control`);
  assert.notEqual(purge.status, 0);
  assert.notEqual(restore.status, 0);
  assert.equal(marker.rows[0].n, 0);
  assert.equal(state.rows[0].state, 'disabled');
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
  otherDb = openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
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
  console.log(JSON.stringify({v2BackupOnV2:'PASS',v2BackupOnView:'BLOCKED_BEFORE_ARTIFACT',v2LedgerBlocked:ledger.status !== 0,sourceState:state.rows[0].state,v2PurgeBlocked:purge.status !== 0,purgeMarkers:marker.rows[0].n,v2RestoreBlocked:restore.status !== 0,ownerWithTransactionCapabilityCanRead:true,missingWrongRollbackAndConcurrentSessionBlocked:true,runtimeRead:runtimeRead.rows[0].n,runtimePrivileges:privileges.rows[0],forgedRuntimeWriteBlocked:forgedWriteBlocked}));
} finally {
  rmSync(backup,{force:true});
  await runtimeDb?.close();
  await otherDb?.close();
  await db?.close();
  if (created) await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);
  await root.close();
}
