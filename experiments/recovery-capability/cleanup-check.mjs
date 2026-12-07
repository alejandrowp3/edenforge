import assert from 'node:assert/strict';
import {sql} from 'drizzle-orm';
import {openDatabase} from '../../src/server/db/connection.ts';
const owner=new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
assert.ok(process.env.EDENFORGE_SPIKE_DEV_HOST && process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(owner.hostname,process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.equal(owner.pathname,'/'+process.env.EDENFORGE_SPIKE_DEV_DATABASE);
const db=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
try {
  const result=await db.db.execute(sql`select count(*)::int as n from pg_database where datname like 'edenforge_cap_probe_%' or datname like 'edenforge_cap_view_%' or datname like 'edenforge_cap_compat_%' or datname like 'edenforge_cap_positive_%' or datname like 'edenforge_cap_runtime_%' or datname like 'edenforge_cap_installer_%' or datname like 'edenforge_cap_roles_%' or datname like 'edenforge_cap_transition_%'`);
  assert.equal(result.rows[0].n,0);
  const identities=await db.db.execute(sql`select count(*)::int as n from neon_auth."user" where name like 'EdenForge checkpoint %' and email like 'checkpoint-%@example.com'`);
  assert.equal(identities.rows[0].n,0);
  console.log(JSON.stringify({remainingSpikeDatabases:result.rows[0].n,remainingSyntheticAuthAccounts:identities.rows[0].n}));
} finally {await db.close();}
