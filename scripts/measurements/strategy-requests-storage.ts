/**
 * F25-3 closure: the same payload sizes, measured on a real PostgreSQL server.
 *
 * `strategy-requests-ceiling.ts` models what PostgreSQL would do. This script
 * replaces the model with measurement, on a disposable Neon Development branch,
 * so the 131,072-byte column check rests on executable evidence:
 *
 *   1. compact JSON UTF-8 bytes  — what the application and the recovery
 *                                  validators measure;
 *   2. `octet_length(content::text)` — what the column check measures;
 *   3. `pg_column_size(content)` — the stored jsonb binary, after TOAST decides
 *                                  whether to compress it.
 *
 * It creates one throwaway table, measures, and drops it. It must never be
 * pointed at Production: it refuses any host that is not an ephemeral compute.
 *
 * Run: VERIFY_DATABASE_URL=... pnpm measure:storage
 */
import { neon } from "@neondatabase/serverless";
import { limits } from "../../src/features/strategy-requests/limits.ts";
import { strategyRows } from "../../src/server/db/strategy-recovery-data.ts";
import {
  compactBytes,
  jsonbTextBytes,
} from "../../tests/fixtures/postgres-json.ts";
import {
  buildCatalog,
  escapeStyleKeys,
  maximalEnvelope,
  textStyleKeys,
} from "../../tests/fixtures/strategy-requests-s1a.ts";

const databaseCeiling = 131_072;
const url = process.env.VERIFY_DATABASE_URL;
if (!url) throw new Error("VERIFY_DATABASE_URL is required");
const host = new URL(url).hostname;
if (!/^ep-[a-z0-9-]+(-pooler)?\.c-15\.us-east-1\.aws\.neon\.tech$/.test(host))
  throw new Error(`refusing to measure against ${host}`);

const sql = neon(url);
const catalog = buildCatalog(1, { key: "catalog-current" });
const probeRow = (content: unknown) => ({
  id: "01938f00-0000-7000-8000-000000000001",
  request_id: "01938f00-0000-7000-8000-000000000002",
  contributor_id: "contributor",
  alias: "Alias",
  content,
  snapshot_version: 1,
  revision: 1,
  state: "active" as const,
  hidden: false,
  requester_seen_revision: 0,
  requester_saved_at: null,
  requester_saved_revision: null,
  created_at: "2026-12-09T00:00:00.000Z",
  updated_at: "2026-12-09T00:00:00.000Z",
});
const recoveryAccepts = (content: unknown) =>
  strategyRows.shape.strategy_proposals.safeParse([probeRow(content)]).success;
const message = (error: unknown) =>
  error instanceof Error ? error.message.slice(0, 160) : String(error);

await sql`drop table if exists payload_probe`;
// The column check is copied verbatim from migration 0013.
await sql`create table payload_probe (
  id text primary key,
  content jsonb not null check ((jsonb_typeof(content)='object'
    AND content->'version'='1'::jsonb AND octet_length(content::text)<=131072) IS TRUE)
)`;

async function probe(label: string, value: unknown) {
  const compact = compactBytes(value);
  const modelled = jsonbTextBytes(value);
  try {
    await sql`insert into payload_probe (id, content)
      values (${label}, ${JSON.stringify(value)}::jsonb)`;
  } catch (error) {
    return {
      label,
      compact,
      modelledJsonbText: modelled,
      accepted: false,
      refusal: message(error),
      recoveryValidatorAccepts: recoveryAccepts(value),
    };
  }
  const [row] = (await sql`select
      octet_length(content::text) as text_bytes,
      pg_column_size(content) as column_bytes,
      content
    from payload_probe where id = ${label}`) as {
    text_bytes: number;
    column_bytes: number;
    content: unknown;
  }[];
  const stored = Number(row.text_bytes);
  return {
    label,
    compact,
    modelledJsonbText: modelled,
    storedJsonbText: stored,
    modelMatchesServer: stored === modelled,
    jsonbTextOverhead: stored - compact,
    pgColumnSize: Number(row.column_bytes),
    // A jsonb value is TOASTed once it no longer fits inline; compression shows
    // up as a stored size well below the uncompressed text.
    toastCompressed: Number(row.column_bytes) < compact,
    compactSurvivesRoundTrip: compactBytes(row.content) === compact,
    recoveryValidatorAccepts: recoveryAccepts(row.content),
    accepted: true,
  };
}

const shapes = [];
for (const style of [...textStyleKeys, ...escapeStyleKeys])
  shapes.push(await probe(style, maximalEnvelope(catalog, style)));

const overhead = jsonbTextBytes({ version: 1, note: "" });
const filler = (bytes: number) => ({
  version: 1,
  note: "x".repeat(bytes - overhead),
});
const boundary = [
  await probe("at-ceiling", filler(databaseCeiling)),
  await probe("one-over", filler(databaseCeiling + 1)),
];

const [storage] = (await sql`select attstorage, attlen
  from pg_attribute
  where attrelid = 'payload_probe'::regclass and attname = 'content'`) as {
  attstorage: string;
}[];
const [toast] = (await sql`select
    coalesce(pg_relation_size(c.reltoastrelid), 0) as toast_bytes,
    c.reltoastrelid <> 0 as has_toast_table
  from pg_class c where c.relname = 'payload_probe'`) as {
  toast_bytes: number;
  has_toast_table: boolean;
}[];
const [server] = (await sql`select version() as version`) as {
  version: string;
}[];

console.log(
  JSON.stringify(
    {
      recordedAt: new Date().toISOString(),
      server: server.version,
      host,
      applicationCeiling: limits.proposalBytes,
      databaseCeiling,
      contentStorageMode: storage.attstorage,
      toast,
      shapes,
      boundary,
    },
    null,
    2,
  ),
);

await sql`drop table payload_probe`;
