// Follow-up to experiment.mjs: three gaps left by the first run. Sanitized output only.
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

// Sanitized before commit: the host check below named the disposable QA endpoint, which was deleted with its
// branch. It now names a placeholder that no Neon endpoint has, so this script cannot connect anywhere as
// committed. It is kept as a record of what was run, not as a runnable tool.
// Sanitized before commit: originally an absolute path on the operator's machine.
const require = createRequire(new URL("../../../package.json", import.meta.url));
const { Client } = require("@neondatabase/serverless");
const ownerUrl = readFileSync(new URL("./owner.env", import.meta.url), "utf8").match(/^OWNER_URL=(.+)$/m)[1].trim();
const base = new URL(ownerUrl);
if (!base.hostname.startsWith("ep-removed-disposable-endpoint.")) throw new Error("unexpected host");
const pooledHost = base.hostname.replace("ep-removed-disposable-endpoint.", "ep-removed-disposable-endpoint-pooler.");
const pw = () => randomBytes(24).toString("hex");
async function connect(user, password, pooled) {
  const u = new URL(ownerUrl);
  u.username = user; u.password = password; if (pooled) u.hostname = pooledHost;
  const c = new Client({ connectionString: u.toString() });
  c.on("error", () => {});
  await c.connect();
  return c;
}
const clean = (m) => String(m).replace(/postgres(ql)?:\/\/\S+/g, "[url]").slice(0, 160);
const attempt = (c, sql, p = []) => c.query(sql, p).then((r) => ({ ok: true, rows: r.rows }), (e) => ({ ok: false, code: e.code ?? null, message: clean(e.message) }));
const log = (id, what, observed) => console.log(JSON.stringify({ id, what, observed }));
const timer = setTimeout(() => { console.log("TIMEOUT"); process.exit(2); }, 90000);

const owner = await connect(base.username, decodeURIComponent(base.password), false);
log("F1", "owner reads neon_auth.user id + createdAt", await attempt(owner,
  `select count(*)::int n, count("createdAt")::int with_created, (select format_type(atttypid,atttypmod) from pg_attribute where attrelid='neon_auth."user"'::regclass and attname='id') id_type from neon_auth."user"`));

const a = pw(), b = pw();
await owner.query(`ALTER ROLE edenforge_admin LOGIN PASSWORD '${a}'`);
const pre = await connect("edenforge_admin", a, false);
log("F2a", "direct connection with current password runs a query", await attempt(pre, "select 1 one"));
await owner.query(`ALTER ROLE edenforge_admin PASSWORD '${b}'`);
log("F2b", "after rotation: NEW direct connection with the old password, query", await connect("edenforge_admin", a, false).then(async (c) => { const r = await attempt(c, "select 1 one"); c.end().catch(() => {}); return r; }, (e) => ({ ok: false, message: clean(e.message) })));
log("F2c", "after rotation: the direct connection opened before rotation, query", await attempt(pre, "select 1 one"));

// Hardened actor: authority only under READ COMMITTED, so every statement sees the current administrators row.
await owner.query(`CREATE OR REPLACE FUNCTION edenforge.admin_actor() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT a.account_id FROM edenforge.administrators a
  WHERE session_user='edenforge_admin' AND current_setting('transaction_isolation')='read committed'
    AND a.account_id=nullif(current_setting('edenforge.user_id',true),'') AND a.revoked_at IS NULL $$`);
const adminId = (await owner.query(`select account_id from edenforge.administrators`)).rows[0].account_id;
await owner.query(`update edenforge.administrators set revoked_at=null`);
const rc = await connect("edenforge_admin", b, false);
const rr = await connect("edenforge_admin", b, false);
await rc.query("BEGIN"); await rc.query("select set_config('edenforge.user_id',$1,true)", [adminId]);
const rcBefore = await attempt(rc, "select edenforge.admin_overview() is not null w");
await rr.query("BEGIN ISOLATION LEVEL REPEATABLE READ"); await rr.query("select set_config('edenforge.user_id',$1,true)", [adminId]);
const rrBefore = await attempt(rr, "select edenforge.admin_overview() is not null w");
await owner.query(`update edenforge.administrators set revoked_at=now()`);
log("F3", "hardened actor (READ COMMITTED required): transactions opened before the revoke", {
  read_committed: { before_revoke: rcBefore.ok, after_revoke: await attempt(rc, "select edenforge.admin_overview()") },
  repeatable_read: { before_revoke: rrBefore.ok ? "authorised" : rrBefore, after_revoke: await attempt(rr, "select edenforge.admin_overview()") },
});
clearTimeout(timer);
console.log("DONE");
process.exit(0);
