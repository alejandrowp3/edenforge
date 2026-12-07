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
const name='edenforge_cap_roles_'+randomBytes(6).toString('hex');let created=false,db;
try{
 await root.db.execute(sql`create database ${sql.identifier(name)}`);created=true;
 owner.pathname='/'+name;process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL=owner.href;
 db=openDatabase('EDENFORGE_TEST_MIGRATION_DATABASE_URL');
 await migrate(db.db,{migrationsFolder:'drizzle',migrationsSchema:'edenforge_migrations'});
 await installBarrier(db.db);
 const roles=(await db.db.execute(sql`select rolname,rolcanlogin,rolsuper,rolbypassrls,
   pg_has_role(oid,(select relowner from pg_class where oid='edenforge.capability_probe_control'::regclass),'MEMBER') as owner_member,
   has_table_privilege(oid,'edenforge.cloud_team_control','SELECT') as view_select,
   has_table_privilege(oid,'edenforge.cloud_team_control','UPDATE') as view_update,
   has_table_privilege(oid,'edenforge.capability_probe_control','SELECT') as backing_select,
   has_table_privilege(oid,'edenforge.capability_probe_control','UPDATE') as backing_update
   from pg_roles where rolcanlogin and (has_table_privilege(oid,'edenforge.cloud_team_control','SELECT') or has_table_privilege(oid,'edenforge.capability_probe_control','SELECT')) order by rolname`)).rows;
 const acl=(await db.db.execute(sql`select c.relname,coalesce(r.rolname,'PUBLIC') as grantee,a.privilege_type
   from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a left join pg_roles r on r.oid=a.grantee
   where c.oid in ('edenforge.cloud_team_control'::regclass,'edenforge.capability_probe_control'::regclass) order by 1,2,3`)).rows;
 const functions=(await db.db.execute(sql`select p.proname,p.prosecdef as security_definer,p.proconfig as settings,
   pg_get_userbyid(p.proowner)=current_user as owner_is_maintenance,
   has_function_privilege('edenforge_runtime',p.oid,'EXECUTE') as runtime_execute,
   exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as public_execute
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='edenforge'
   and p.proname in ('capability_probe_guard','legacy_account_guard','recovery_write_guard','keep_source_fenced','resolve_collection_share','resolve_collection_share_with_privacy') order by p.proname`)).rows;
 console.log(JSON.stringify({roles,explicitAndOwnerAcl:acl,functions}));
}finally{
 const closed=await Promise.allSettled([db?.close()]);
 try{if(created)await root.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);}finally{await root.close();}
 if(closed.some(x=>x.status==='rejected'))throw Error('Temporary cleanup incomplete');
}
