// Isolated experiment only: never run this against a shared database.
import {sql} from 'drizzle-orm';

export async function installBarrier(db,{failAfterRename=false}={}) {
  return db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(983042)`);
    await tx.execute(sql`alter table edenforge.cloud_team_control rename to capability_probe_control`);
    if(failAfterRename) throw new Error('synthetic installation rollback');
    await tx.execute(sql`create function edenforge.capability_probe_guard() returns boolean language plpgsql volatile set search_path=pg_catalog as $$ begin if session_user <> 'edenforge_runtime' and (session_user <> pg_get_userbyid((select relowner from pg_class where oid='edenforge.capability_probe_control'::regclass)) or coalesce(current_setting('edenforge.capability', true),'') <> 'v3') then raise exception 'maintenance capability required'; end if; return true; end $$`);
    await tx.execute(sql`create view edenforge.cloud_team_control with (security_barrier=true) as select * from edenforge.capability_probe_control where edenforge.capability_probe_guard()`);
    await tx.execute(sql`grant select on edenforge.cloud_team_control to edenforge_runtime`);
  });
}
