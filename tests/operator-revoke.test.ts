import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  parseRevokeTarget,
  revokeRecord,
} from "../src/server/sharing/revoke-target.ts";

const id = "3f2b6c1e-8a4d-4c7b-9e21-0123456789ab";
const digest = "a1".repeat(32);
const token = "Ab3_-".repeat(6) + "Zz";

test("R9: a link is named by its share id or its report reference, for one feature", () => {
  assert.deepEqual(parseRevokeTarget("team", id), {
    feature: "team",
    by: "id",
    id,
  });
  assert.deepEqual(parseRevokeTarget("collection", digest), {
    feature: "collection",
    by: "digest",
    digest,
  });
  // The form the Contact page shows.
  assert.deepEqual(parseRevokeTarget("team", `team-${digest}`), {
    feature: "team",
    by: "digest",
    digest,
  });
  assert.deepEqual(parseRevokeTarget("collection", `collection-${digest}`), {
    feature: "collection",
    by: "digest",
    digest,
  });
});

test("R9: a reference from another kind of page is refused", () => {
  assert.throws(
    () => parseRevokeTarget("team", `collection-${digest}`),
    /reference-mismatch/,
  );
  assert.throws(
    () => parseRevokeTarget("collection", `team-${digest}`),
    /reference-mismatch/,
  );
  // Strategy Requests are taken down by request id, never by this command.
  assert.throws(
    () => parseRevokeTarget("team", `request-${digest}`),
    /reference-mismatch/,
  );
  for (const bad of [undefined, "", "request", "teams", "TEAM", "*"])
    assert.throws(() => parseRevokeTarget(bad, id), /invalid-feature/);
});

test("R9: tokens, links, prefixes and patterns never get as far as a connection", () => {
  for (const bad of [
    undefined,
    "",
    "*",
    "%",
    token,
    `#s=${token}`,
    `https://edenforge.example/t#s=${token}`,
    `/t#s=${token}`,
    digest.slice(0, 12),
    digest.slice(1),
    digest + "a",
    digest.toUpperCase(),
    `team-${digest.toUpperCase()}`,
    `team-${digest} `,
    `team-${digest},team-${digest}`,
    id.toUpperCase(),
    id + " ",
    `${id},${id}`,
    id.replaceAll("-", ""),
    "--from-link",
  ])
    assert.throws(
      () => parseRevokeTarget("team", bad),
      /invalid-link/,
      String(bad),
    );
});

test("R9: the operator's record holds the share id and outcome and nothing that identifies or opens the link", () => {
  const at = new Date("2026-12-13T10:00:00.000Z");
  const revoked = revokeRecord(
    "team",
    {
      outcome: "revoked",
      shareId: id,
      revokedAt: "2026-12-13T10:00:00.000Z",
      accountMark: "0123456789ab",
    },
    at,
  );
  assert.equal(
    revoked,
    `2026-12-13T10:00:00.000Z revoke-link team revoked share=${id} revoked-at=2026-12-13T10:00:00.000Z account=0123456789ab`,
  );
  assert.doesNotMatch(revoked, /[a-f0-9]{13,}(?![0-9a-f-])/);
  const again = revokeRecord(
    "collection",
    {
      outcome: "already-revoked",
      shareId: id,
      revokedAt: "2026-12-01T00:00:00.000Z",
      accountMark: "0123456789ab",
    },
    at,
  );
  assert.match(
    again,
    /collection already-revoked .*revoked-at=2026-12-01T00:00:00\.000Z/,
  );
  // A missing record is its own outcome and never reads as a revocation.
  const missing = revokeRecord("team", { outcome: "not-found" }, at);
  assert.equal(missing, "2026-12-13T10:00:00.000Z revoke-link team not-found");
  assert.doesNotMatch(missing, /revoked/);
});

test("R9: the command keeps the purge and takedown lock order and writes only revoked_at", () => {
  const source = readFileSync(
    new URL("../src/server/sharing/operator-revoke.ts", import.meta.url),
    "utf8",
  );
  const order = [
    "current_setting('transaction_isolation')",
    "pg_advisory_xact_lock_shared(${teamFenceLock})",
    "edenforge.cloud_team_control_backing",
    "set_config('edenforge.maintenance_capability','strategy-requests-v4',true)",
    "pg_advisory_xact_lock(${accountLock(owner)})",
    "hashtextextended(${String(found.token_digest)},983048)",
    "for update",
    "set revoked_at=",
  ].map((step) => source.indexOf(step));
  assert.ok(
    order.every((at) => at >= 0),
    `missing step: ${order}`,
  );
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  // One UPDATE, no DELETE or INSERT, and no un-revoke.
  assert.equal(source.match(/\bupdate \$\{table\}/g)?.length, 1);
  assert.doesNotMatch(source, /\b(delete from|insert into)\b/i);
  assert.doesNotMatch(source, /revoked_at\s*=\s*null/i);
  const script = readFileSync(
    new URL("../scripts/database.ts", import.meta.url),
    "utf8",
  );
  // The script prints the fixed record and fixed refusals only.
  assert.match(script, /revokeRecord\(/);
  assert.doesNotMatch(script, /from-link/);
});
