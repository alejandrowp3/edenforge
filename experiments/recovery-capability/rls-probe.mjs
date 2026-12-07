import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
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
const dbName = 'edenforge_cap_probe_' + randomBytes(6).toString('hex');
let created = false, db;
try {
  await root.db.execute(sql`create database ${sql.identifier(dbName)}`);
  created = true;
  owner.pathname = '/' + dbName;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = owner.href;
  db = openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
  const roles = await db.db.execute(sql`select current_user as name, rolbypassrls as bypass, rolsuper as superuser from pg_roles where rolname=current_user`);
  const members = await db.db.execute(sql`select pg_has_role(current_user,'edenforge_runtime','MEMBER') as owner_is_runtime_member, pg_has_role('edenforge_runtime',current_user,'MEMBER') as runtime_is_owner_member`);
  await db.db.execute(sql`create table public.capability_probe (id integer primary key)`);
  await db.db.execute(sql`insert into public.capability_probe values (1)`);
  await db.db.execute(sql`alter table public.capability_probe enable row level security`);
  await db.db.execute(sql`alter table public.capability_probe force row level security`);
  await db.db.execute(sql`create policy capability_probe_policy on public.capability_probe using (current_setting('edenforge.capability', true) = 'v3')`);
  const missing = await db.db.execute(sql`select count(*)::int as n from public.capability_probe`);
  const allowed = await db.db.transaction(async tx => {
    await tx.execute(sql`select set_config('edenforge.capability', 'v3', true)`);
    return tx.execute(sql`select count(*)::int as n from public.capability_probe`);
  });
  const after = await db.db.execute(sql`select count(*)::int as n from public.capability_probe`);
  console.log(JSON.stringify({ownerBypassesRls: roles.rows[0].bypass, ownerIsSuperuser: roles.rows[0].superuser, ...members.rows[0], noCapabilityVisible: missing.rows[0].n, inTransactionVisible: allowed.rows[0].n, afterTransactionVisible: after.rows[0].n}));
} finally {
  const closed=await Promise.allSettled([db?.close()]);
  try {if (created) await root.db.execute(sql`drop database ${sql.identifier(dbName)} with (force)`);}
  finally {await root.close();}
  if(closed.some(x=>x.status==='rejected')) throw new Error('Temporary cleanup incomplete; inspect development database prefixes');
}
