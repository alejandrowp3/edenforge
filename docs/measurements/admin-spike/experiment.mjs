// Disposable QA experiment. Prints sanitized observations only (no passwords, no URLs).
import { createRequire } from "node:module";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

// Sanitized before commit: the host check below named the disposable QA endpoint, which was deleted with its
// branch. It now names a placeholder that no Neon endpoint has, so this script cannot connect anywhere as
// committed. It is kept as a record of what was run, not as a runnable tool.
// Sanitized before commit: originally an absolute path on the operator's machine.
const require = createRequire(new URL("../../../package.json", import.meta.url));
const { Client } = require("@neondatabase/serverless");

const ownerUrl = readFileSync(new URL("./owner.env", import.meta.url), "utf8")
  .match(/^OWNER_URL=(.+)$/m)[1]
  .trim();
const base = new URL(ownerUrl);
if (!base.hostname.startsWith("ep-removed-disposable-endpoint.")) throw new Error("unexpected host");
const directHost = base.hostname;
const pooledHost = directHost.replace("ep-removed-disposable-endpoint.", "ep-removed-disposable-endpoint-pooler.");

const pw = () => randomBytes(24).toString("hex");
const secrets = { admin: pw(), runtime: pw(), probe: pw(), reader: pw() };
const urlFor = (user, password, pooled) => {
  const u = new URL(ownerUrl);
  u.username = user;
  u.password = password;
  u.hostname = pooled ? pooledHost : directHost;
  return u.toString();
};
async function connect(user, password, pooled) {
  const c = new Client({ connectionString: urlFor(user, password, pooled) });
  c.on("error", () => {});
  await c.connect();
  return c;
}
const clean = (m) => String(m).replace(/postgres(ql)?:\/\/\S+/g, "[url]").slice(0, 160);
async function attempt(c, sql, params = []) {
  try {
    const r = await c.query(sql, params);
    return { ok: true, rows: r.rows };
  } catch (e) {
    return { ok: false, code: e.code ?? null, message: clean(e.message) };
  }
}
async function asActor(c, actor, sql, params = [], isolation = "") {
  await c.query(`BEGIN ${isolation}`);
  try {
    await c.query("select set_config('edenforge.user_id',$1,true)", [actor ?? ""]);
    const r = await c.query(sql, params);
    await c.query("COMMIT");
    return { ok: true, rows: r.rows };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    return { ok: false, code: e.code ?? null, message: clean(e.message) };
  }
}
const out = [];
const log = (id, what, observed) => {
  out.push({ id, what, observed });
  console.log(JSON.stringify({ id, what, observed }));
};
const brief = (r) => (r.ok ? { ok: true, rows: r.rows } : { ok: false, code: r.code, message: r.message });

const owner = await connect(base.username, decodeURIComponent(base.password), false);
const one = async (sql, p) => (await owner.query(sql, p)).rows;

// ---------- setup (experimental objects only) ----------
const setup = [
  `ALTER ROLE edenforge_runtime PASSWORD '${secrets.runtime}'`,
  `CREATE ROLE edenforge_admin LOGIN NOINHERIT PASSWORD '${secrets.admin}'`,
  `CREATE ROLE x_public_probe LOGIN NOINHERIT PASSWORD '${secrets.probe}'`,
  `CREATE ROLE x_auth_reader LOGIN NOINHERIT PASSWORD '${secrets.reader}'`,
  `GRANT USAGE ON SCHEMA edenforge TO edenforge_admin, x_public_probe`,
  `CREATE TABLE edenforge.administrators (account_id text PRIMARY KEY CHECK (account_id ~ '^[A-Za-z0-9_-]{1,255}$'), granted_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz)`,
  `CREATE TABLE edenforge.account_sanctions (account_id text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('warning','suspended','banned')), reason text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE edenforge.admin_actions (seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, admin_id text NOT NULL, command_id uuid NOT NULL, action text NOT NULL, target text NOT NULL CHECK (length(target) <= 64), request_hash text NOT NULL, outcome jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (admin_id, command_id))`,
  ...["administrators", "account_sanctions", "admin_actions"].flatMap((t) => [
    `ALTER TABLE edenforge.${t} ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE edenforge.${t} FORCE ROW LEVEL SECURITY`,
    `REVOKE ALL ON edenforge.${t} FROM PUBLIC, edenforge_runtime, edenforge_admin`,
    `CREATE POLICY ${t}_owner ON edenforge.${t} FOR ALL TO CURRENT_USER USING (true) WITH CHECK (true)`,
  ]),
  `CREATE FUNCTION edenforge.admin_actor() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
     SELECT a.account_id FROM edenforge.administrators a
     WHERE session_user='edenforge_admin'
       AND a.account_id=nullif(current_setting('edenforge.user_id',true),'')
       AND a.revoked_at IS NULL $$`,
  `CREATE FUNCTION edenforge.admin_overview() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
   DECLARE actor text := edenforge.admin_actor();
   BEGIN
     IF actor IS NULL THEN RAISE EXCEPTION 'admin-unavailable' USING ERRCODE='42501'; END IF;
     RETURN jsonb_build_object(
       'registered',(SELECT count(*) FROM neon_auth."user"),
       'registered_by_day',(SELECT coalesce(jsonb_object_agg(d,n),'{}'::jsonb) FROM (
          SELECT ("createdAt" AT TIME ZONE 'UTC')::date::text AS d, count(*) AS n FROM neon_auth."user"
          WHERE "createdAt" >= now()-interval '30 days' GROUP BY 1) s),
       'cloud_accounts',(SELECT count(*) FROM edenforge.collection_revisions),
       'teams',(SELECT count(*) FROM edenforge.teams),
       'collection_links',(SELECT count(*) FROM edenforge.collection_shares),
       'team_links',(SELECT count(*) FROM edenforge.team_shares),
       'requests',(SELECT count(*) FROM edenforge.strategy_requests),
       'proposals',(SELECT count(*) FROM edenforge.strategy_proposals));
   END $$`,
  `CREATE FUNCTION edenforge.admin_accounts(page_limit integer) RETURNS TABLE(id uuid, registered_at timestamptz)
   LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
   BEGIN
     IF edenforge.admin_actor() IS NULL THEN RAISE EXCEPTION 'admin-unavailable' USING ERRCODE='42501'; END IF;
     RETURN QUERY SELECT u.id, u."createdAt" FROM neon_auth."user" u
       ORDER BY u."createdAt" DESC, u.id LIMIT least(greatest(coalesce(page_limit,1),1),50);
   END $$`,
  `CREATE FUNCTION edenforge.admin_sanction(cmd uuid, target text, kind text, reason text) RETURNS jsonb
   LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
   DECLARE actor text := edenforge.admin_actor(); fingerprint text; prior edenforge.admin_actions%ROWTYPE; result jsonb;
   BEGIN
     IF actor IS NULL THEN RAISE EXCEPTION 'admin-unavailable' USING ERRCODE='42501'; END IF;
     IF cmd IS NULL OR target IS NULL OR target !~ '^[A-Za-z0-9_-]{1,255}$' OR kind IS NULL OR reason IS NULL
        OR length(reason) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid-input'; END IF;
     IF EXISTS (SELECT 1 FROM edenforge.administrators a WHERE a.account_id=target AND a.revoked_at IS NULL)
       THEN RAISE EXCEPTION 'target-is-administrator'; END IF;
     PERFORM pg_advisory_xact_lock(hashtextextended(actor || ':' || cmd::text, 983060));
     fingerprint := encode(sha256(convert_to(jsonb_build_array('sanction',target,kind,reason)::text,'UTF8')),'hex');
     SELECT * INTO prior FROM edenforge.admin_actions WHERE admin_id=actor AND command_id=cmd;
     IF FOUND THEN
       IF prior.request_hash <> fingerprint THEN RAISE EXCEPTION 'command-conflict'; END IF;
       RETURN prior.outcome;
     END IF;
     INSERT INTO edenforge.account_sanctions AS s (account_id,kind,reason) VALUES (target,kind,reason)
       ON CONFLICT (account_id) DO UPDATE SET kind=excluded.kind, reason=excluded.reason, updated_at=now();
     result := jsonb_build_object('target',target,'kind',kind,'appliedAt',statement_timestamp());
     INSERT INTO edenforge.admin_actions (admin_id,command_id,action,target,request_hash,outcome)
       VALUES (actor,cmd,'sanction',target,fingerprint,result);
     RETURN result;
   END $$`,
  `REVOKE ALL ON FUNCTION edenforge.admin_actor(), edenforge.admin_overview(), edenforge.admin_accounts(integer), edenforge.admin_sanction(uuid,text,text,text) FROM PUBLIC`,
  `GRANT EXECUTE ON FUNCTION edenforge.admin_overview(), edenforge.admin_accounts(integer), edenforge.admin_sanction(uuid,text,text,text) TO edenforge_admin`,
];
for (const s of setup) await owner.query(s);

const users = await one(`select id::text from neon_auth."user" order by "createdAt", id`);
const adminId = users[0].id;
const playerId = users[1].id;
await owner.query(`insert into edenforge.administrators(account_id) values ($1)`, [adminId]);
log("S0", "owner identity and attributes", (await one(
  `select current_user::text cu, r.rolsuper, r.rolbypassrls, r.rolcreaterole,
     (select count(*) from edenforge_migrations.__drizzle_migrations) as migrations
   from pg_roles r where r.rolname=current_user`))[0]);

// ---------- Experiment 1: Neon Auth metadata ----------
log("E1.1", "owner reads user id + createdAt (count)", brief(await attempt(owner,
  `select count(*)::int n, count("createdAt")::int with_created, pg_typeof(min(id))::text id_type from neon_auth."user"`)));
log("E1.2", "privileges of owner on neon_auth tables (catalog)", (await one(
  `select c.relname, has_table_privilege(current_user,c.oid,'select') sel, has_table_privilege(current_user,c.oid,'insert') ins,
          has_table_privilege(current_user,c.oid,'update') upd, has_table_privilege(current_user,c.oid,'delete') del
   from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='neon_auth' and c.relkind='r' order by 1`)));
log("E1.3", "owner grants schema usage + column-limited select to x_auth_reader", [
  brief(await attempt(owner, `GRANT USAGE ON SCHEMA neon_auth TO x_auth_reader`)),
  brief(await attempt(owner, `GRANT SELECT (id, "createdAt") ON neon_auth."user" TO x_auth_reader`)),
].map((r) => (r.ok ? "granted" : r)));
const reader = await connect("x_auth_reader", secrets.reader, true);
log("E1.4", "x_auth_reader: select id, createdAt", brief(await attempt(reader, `select count(*)::int n from (select id, "createdAt" from neon_auth."user") s`)));
for (const [k, sql] of Object.entries({
  "user.email": `select email from neon_auth."user" limit 1`,
  "user.name": `select name from neon_auth."user" limit 1`,
  "user.*": `select * from neon_auth."user" limit 1`,
  "session": `select token from neon_auth.session limit 1`,
  "account": `select "accessToken" from neon_auth.account limit 1`,
  "jwks": `select "privateKey" from neon_auth.jwks limit 1`,
  "verification": `select value from neon_auth.verification limit 1`,
  "project_config": `select social_providers from neon_auth.project_config limit 1`,
  "update user": `update neon_auth."user" set name=name`,
})) log("E1.5", `x_auth_reader denied: ${k}`, brief(await attempt(reader, sql)));
await reader.end();
const runtime = await connect("edenforge_runtime", secrets.runtime, true);
const admin = await connect("edenforge_admin", secrets.admin, true);
log("E1.6", "edenforge_runtime direct read of neon_auth.user", brief(await attempt(runtime, `select id from neon_auth."user" limit 1`)));
log("E1.7", "edenforge_admin direct read of neon_auth.user (no grant)", brief(await attempt(admin, `select id from neon_auth."user" limit 1`)));
log("E1.8", "edenforge_admin via bounded function admin_overview()", brief(await asActor(admin, adminId, `select edenforge.admin_overview() o`)));
const acc = await asActor(admin, adminId, `select * from edenforge.admin_accounts(1000)`);
log("E1.9", "admin_accounts(1000): columns and row cap", acc.ok ? { ok: true, columns: Object.keys(acc.rows[0] ?? {}), rows: acc.rows.length } : brief(acc));

// ---------- Experiment 2: execute-only admin role ----------
log("E2.1", "catalog: admin function hardening", await one(
  `select p.proname, p.prosecdef, p.proconfig::text, pg_get_userbyid(p.proowner) owner, p.proacl::text acl
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='edenforge' and p.proname like 'admin\\_%' order by 1`));
log("E2.2", "catalog: who may execute each admin function", await one(
  `select p.proname, has_function_privilege('edenforge_runtime',p.oid,'execute') runtime,
          has_function_privilege('edenforge_admin',p.oid,'execute') admin,
          has_function_privilege('x_public_probe',p.oid,'execute') probe,
          has_function_privilege('public',p.oid,'execute') public
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='edenforge' and p.proname like 'admin\\_%' order by 1`));
log("E2.3", "catalog: edenforge_admin table privileges anywhere in edenforge/neon_auth (expect none)", await one(
  `select n.nspname||'.'||c.relname rel from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname in ('edenforge','neon_auth','edenforge_migrations') and c.relkind in ('r','v','m','S')
     and (has_table_privilege('edenforge_admin',c.oid,'select,insert,update,delete')
       or has_any_column_privilege('edenforge_admin',c.oid,'select,insert,update')) order by 1`));
log("E2.4", "catalog: non-admin edenforge functions edenforge_admin may execute (expect none)", await one(
  `select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='edenforge' and p.proname not like 'admin\\_%' and has_function_privilege('edenforge_admin',p.oid,'execute') order by 1`));
log("E2.5", "catalog: edenforge_runtime privileges on admin tables (expect none)", await one(
  `select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='edenforge' and c.relname in ('administrators','account_sanctions','admin_actions')
     and (has_table_privilege('edenforge_runtime',c.oid,'select,insert,update,delete')
       or has_any_column_privilege('edenforge_runtime',c.oid,'select,insert,update'))`));

for (const [k, sql] of Object.entries({
  "runtime executes admin_overview with admin id set": `select edenforge.admin_overview()`,
  "runtime executes admin_sanction": `select edenforge.admin_sanction('${randomUUID()}'::uuid,'${playerId}','banned','x')`,
  "runtime executes admin_actor": `select edenforge.admin_actor()`,
  "runtime reads administrators": `select * from edenforge.administrators`,
  "runtime inserts administrators": `insert into edenforge.administrators(account_id) values ('${playerId}')`,
  "runtime reads admin_actions": `select * from edenforge.admin_actions`,
  "runtime reads account_sanctions": `select * from edenforge.account_sanctions`,
})) log("E2.6", k, brief(await asActor(runtime, adminId, sql)));

for (const [k, sql] of Object.entries({
  "admin role reads administrators": `select * from edenforge.administrators`,
  "admin role inserts administrators (self-promotion)": `insert into edenforge.administrators(account_id) values ('${playerId}')`,
  "admin role updates administrators": `update edenforge.administrators set revoked_at=null`,
  "admin role reads admin_actions": `select * from edenforge.admin_actions`,
  "admin role deletes admin_actions": `delete from edenforge.admin_actions`,
  "admin role writes account_sanctions directly": `insert into edenforge.account_sanctions values ('${playerId}','banned','x')`,
  "admin role executes admin_actor directly": `select edenforge.admin_actor()`,
  "admin role reads collection_forms": `select * from edenforge.collection_forms limit 1`,
  "admin role reads teams": `select * from edenforge.teams limit 1`,
  "admin role reads team_shares": `select * from edenforge.team_shares limit 1`,
  "admin role reads collection_shares": `select * from edenforge.collection_shares limit 1`,
  "admin role reads strategy_requests": `select * from edenforge.strategy_requests limit 1`,
  "admin role reads strategy_proposals": `select * from edenforge.strategy_proposals limit 1`,
  "admin role reads account_deletions": `select * from edenforge.account_deletions limit 1`,
  "admin role calls resolve_team_share": `select edenforge.resolve_team_share(repeat('a',64))`,
  "admin role creates table in edenforge": `create table edenforge.x_probe(i int)`,
})) log("E2.7", k, brief(await asActor(admin, adminId, sql)));

const probe = await connect("x_public_probe", secrets.probe, true);
log("E2.8", "PUBLIC-only role (schema usage granted) executes admin_overview", brief(await asActor(probe, adminId, `select edenforge.admin_overview()`)));
await probe.end();

log("E2.9", "admin role, no actor set", brief(await asActor(admin, "", `select edenforge.admin_overview()`)));
log("E2.10", "admin role, actor = non-administrator account", brief(await asActor(admin, playerId, `select edenforge.admin_overview()`)));
log("E2.11", "admin role, actor = unknown id", brief(await asActor(admin, "not-a-real-account", `select edenforge.admin_overview()`)));
log("E2.12", "admin role, actor set at SESSION level outside a transaction then call (pooler transaction mode)", await (async () => {
  const a = await attempt(admin, `select set_config('edenforge.user_id',$1,false)`, [adminId]);
  const b = await attempt(admin, `select edenforge.admin_overview() is not null as worked`);
  await attempt(admin, `select set_config('edenforge.user_id','',false)`);
  return { set: a.ok, call: brief(b) };
})());
log("E2.13", "search_path shadowing attempt: temp table named administrators + search_path=pg_temp", await (async () => {
  await admin.query("BEGIN");
  const r = [];
  r.push(brief(await attempt(admin, `create temp table administrators(account_id text, revoked_at timestamptz) on commit drop`)));
  r.push(brief(await attempt(admin, `insert into administrators values ($1,null)`, [playerId])));
  r.push(brief(await attempt(admin, `set local search_path = pg_temp, edenforge, public`)));
  await attempt(admin, `select set_config('edenforge.user_id',$1,true)`, [playerId]);
  r.push(brief(await attempt(admin, `select edenforge.admin_overview()`)));
  await admin.query("ROLLBACK").catch(() => {});
  return r.map((x) => (x.ok ? "ok" : x));
})());

// commands
const c1 = randomUUID();
const first = await asActor(admin, adminId, `select edenforge.admin_sanction($1::uuid,$2,'suspended','spam links') o`, [c1, playerId]);
log("E2.14", "sanction command (first execution)", brief(first));
const state = async () => (await one(
  `select (select jsonb_agg(jsonb_build_object('account',account_id,'kind',kind) order by account_id) from edenforge.account_sanctions) sanctions,
          (select count(*)::int from edenforge.admin_actions) audit_rows`))[0];
log("E2.15", "owner view after first execution", await state());
const replay = await asActor(admin, adminId, `select edenforge.admin_sanction($1::uuid,$2,'suspended','spam links') o`, [c1, playerId]);
log("E2.16", "exact replay returns stored outcome", { identical: replay.ok && JSON.stringify(replay.rows) === JSON.stringify(first.rows), after: await state() });
log("E2.17", "same command id, different content", { result: brief(await asActor(admin, adminId, `select edenforge.admin_sanction($1::uuid,$2,'banned','spam links') o`, [c1, playerId])), after: await state() });
const longTarget = "t".repeat(100);
log("E2.18", "atomicity: state write succeeds, audit insert violates a constraint", { result: brief(await asActor(admin, adminId, `select edenforge.admin_sanction($1::uuid,$2,'warning','x') o`, [randomUUID(), longTarget])), sanction_row_for_target: (await one(`select count(*)::int n from edenforge.account_sanctions where account_id=$1`, [longTarget]))[0].n, after: await state() });
log("E2.19", "atomicity: caller rolls back after a successful call", await (async () => {
  await admin.query("BEGIN");
  await admin.query("select set_config('edenforge.user_id',$1,true)", [adminId]);
  const r = await attempt(admin, `select edenforge.admin_sanction($1::uuid,'rollback-target','warning','x') o`, [randomUUID()]);
  await admin.query("ROLLBACK");
  return { call_ok: r.ok, after: await state() };
})());
log("E2.20", "administrator cannot be sanctioned", brief(await asActor(admin, adminId, `select edenforge.admin_sanction($1::uuid,$2,'banned','x') o`, [randomUUID(), adminId])));

// revocation
const adminDirect = await connect("edenforge_admin", secrets.admin, false);
const adminTx = await connect("edenforge_admin", secrets.admin, true);
const adminRR = await connect("edenforge_admin", secrets.admin, false);
log("E2.21", "before revoke: pooled and direct connections authorised", {
  pooled: (await asActor(admin, adminId, `select edenforge.admin_overview() is not null w`)).ok,
  direct: (await asActor(adminDirect, adminId, `select edenforge.admin_overview() is not null w`)).ok,
});
await adminTx.query("BEGIN");
await adminTx.query("select set_config('edenforge.user_id',$1,true)", [adminId]);
const txBefore = await attempt(adminTx, `select edenforge.admin_overview() is not null w`);
await adminRR.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
await adminRR.query("select set_config('edenforge.user_id',$1,true)", [adminId]);
const rrBefore = await attempt(adminRR, `select edenforge.admin_overview() is not null w`);
await owner.query(`update edenforge.administrators set revoked_at=now() where account_id=$1`, [adminId]);
log("E2.22", "after CLI-style row revoke, SAME already-open connections", {
  pooled_next_transaction: brief(await asActor(admin, adminId, `select edenforge.admin_overview()`)),
  direct_next_transaction: brief(await asActor(adminDirect, adminId, `select edenforge.admin_overview()`)),
  read_committed_tx_open_before_revoke: { before: txBefore.ok, next_statement: brief(await attempt(adminTx, `select edenforge.admin_overview()`)) },
  repeatable_read_tx_open_before_revoke: { before: rrBefore.ok, next_statement_read: brief(await attempt(adminRR, `select edenforge.admin_overview() is not null w`)), next_statement_write: brief(await attempt(adminRR, `select edenforge.admin_sanction($1::uuid,$2,'banned','after revoke') o`, [randomUUID(), playerId])) },
});
await adminTx.query("ROLLBACK").catch(() => {});
await adminRR.query("ROLLBACK").catch(() => {});
log("E2.23", "state after revoke attempts", await state());

// password rotation and termination (authority re-granted to isolate connection behaviour)
await owner.query(`update edenforge.administrators set revoked_at=null where account_id=$1`, [adminId]);
const newPw = pw();
await owner.query(`ALTER ROLE edenforge_admin PASSWORD '${newPw}'`);
log("E2.24", "after password change: existing connections", {
  pooled_existing: brief(await asActor(admin, adminId, `select edenforge.admin_overview() is not null w`)),
  direct_existing: brief(await asActor(adminDirect, adminId, `select edenforge.admin_overview() is not null w`)),
  new_connection_old_password_pooled: await connect("edenforge_admin", secrets.admin, true).then(async (c) => { const r = await attempt(c, "select 1 one"); await c.end().catch(() => {}); return { connected: true, query: brief(r) }; }, (e) => ({ connected: false, message: clean(e.message) })),
  new_connection_old_password_direct: await connect("edenforge_admin", secrets.admin, false).then(async (c) => { await c.end().catch(() => {}); return { connected: true }; }, (e) => ({ connected: false, message: clean(e.message) })),
});
log("E2.25", "owner sees edenforge_admin backends", await one(`select count(*)::int backends from pg_stat_activity where usename='edenforge_admin'`));
log("E2.26", "owner sets NOLOGIN then terminates edenforge_admin backends", {
  nologin: brief(await attempt(owner, `ALTER ROLE edenforge_admin NOLOGIN`)),
  terminate: brief(await attempt(owner, `select count(*) filter (where pg_terminate_backend(pid))::int terminated from pg_stat_activity where usename='edenforge_admin'`)),
});
await new Promise((r) => setTimeout(r, 1500));
log("E2.27", "after NOLOGIN + terminate: existing connections", {
  pooled_existing: brief(await asActor(admin, adminId, `select edenforge.admin_overview() is not null w`).catch((e) => ({ ok: false, message: clean(e.message) }))),
  direct_existing: brief(await asActor(adminDirect, adminId, `select edenforge.admin_overview() is not null w`).catch((e) => ({ ok: false, message: clean(e.message) }))),
  new_connection_new_password: await connect("edenforge_admin", newPw, true).then(async (c) => { const r = await attempt(c, "select 1 one"); await c.end().catch(() => {}); return { connected: true, query: brief(r) }; }, (e) => ({ connected: false, message: clean(e.message) })),
});

for (const c of [admin, adminDirect, adminTx, adminRR, runtime, owner]) await c.end().catch(() => {});
console.log("DONE " + out.length);
