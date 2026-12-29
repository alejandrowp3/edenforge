import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../team-sharing/crypto.ts";

export const hashRecoveryId = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const account = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const time = z.iso.datetime({ offset: true });
const positive = z.number().int().positive();
const counter = z.number().int().nonnegative();
const object = z.record(z.string(), z.unknown());
/**
 * Recovery measures the compact JSON of the row the driver already decoded, while
 * the column check measures `octet_length(content::text)`, the jsonb text form.
 * jsonb text is never shorter than compact JSON (it adds `": "` and `", "`), so a
 * validator set to the column ceiling cannot reject a row the database accepted.
 * Restore validates what the schema permits, never what the editor permits.
 */
const sized = (bytes: number) =>
  object.refine((value) => Buffer.byteLength(JSON.stringify(value)) <= bytes);
/** `strategy_proposals.content` column check in migration 0013. */
const databaseProposalBytes = 131_072;
/** `strategy_requests.snapshot` column check in migration 0013. */
const databaseSnapshotBytes = 524_288;
const requestState = z.enum(["open", "closed"]);
const contributorKey = (request: string, contributor: string) =>
  JSON.stringify([request, contributor]);
const video = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  start: counter.max(43199).optional(),
  note: z.string().max(200).optional(),
});
const disclosure = z.strictObject({
  stellar: z.boolean(),
  rarity: z.boolean(),
  points: z.boolean(),
});
export const strategyRows = z.strictObject({
  strategy_requests: z.array(
    z.strictObject({
      id: z.uuidv7(),
      owner_id: account,
      title: z.string().min(1).max(120),
      description: z.string().max(2000),
      constraints: z.array(z.string().max(120)).max(8),
      videos: z.array(video).max(3),
      status: requestState,
      created_at: time,
      updated_at: time,
      closed_at: time.nullable(),
      expires_at: time,
      link_generation: positive,
      link_namespace: z.uuid(),
      key_version: positive.max(32767),
      token_digest: digest,
      snapshot: z
        .strictObject({
          version: z.literal(1),
          disclosure,
          forms: z.array(
            z.strictObject({
              formId: z.string(),
              awakened: z.boolean().nullable(),
              rarity: z.number().int().min(2).max(5).nullable(),
              points: counter.max(255).nullable(),
            }),
          ),
          team: object.optional(),
          characters: z.enum(["owned", "any"]).optional(),
        })
        .refine(
          (value) =>
            Buffer.byteLength(JSON.stringify(value)) <= databaseSnapshotBytes,
        ),
      snapshot_version: positive,
      snapshot_refreshed_at: time,
      snapshot_history: z
        .array(
          z.strictObject({
            version: positive,
            at: time,
            forms: counter,
            disclosure,
          }),
        )
        .max(32),
      revision: positive,
      next_handle: positive,
      // Absent from backups taken before 0017. Left absent here, never defaulted:
      // the ledger's digest covers the rows exactly as they were captured.
      accept_guests: z.boolean().optional(),
    }),
  ),
  strategy_request_contributors: z.array(
    z.strictObject({
      request_id: z.uuidv7(),
      contributor_id: account,
      handle: positive,
      alias_history: z.array(z.string().max(40)).max(3),
      created_at: time,
    }),
  ),
  strategy_proposals: z.array(
    z.strictObject({
      id: z.uuidv7(),
      request_id: z.uuidv7(),
      contributor_id: account,
      alias: z.string().min(1).max(40),
      content: sized(databaseProposalBytes),
      snapshot_version: positive,
      revision: positive,
      state: z.enum(["active", "withdrawn"]),
      hidden: z.boolean(),
      requester_seen_revision: counter,
      requester_saved_at: time.nullable(),
      requester_saved_revision: positive.nullable(),
      created_at: time,
      updated_at: time,
    }),
  ),
  strategy_request_blocks: z.array(
    z.strictObject({
      request_id: z.uuidv7(),
      contributor_id: account,
      created_at: time,
    }),
  ),
  strategy_request_deletions: z.array(
    z.strictObject({
      request_digest: digest,
      deleted_at: time,
    }),
  ),
  strategy_write_budget: z.array(
    z.strictObject({
      owner_id: account,
      day: z.iso.date(),
      kind: z.enum(["request", "proposal", "marker"]),
      count: positive,
    }),
  ),
});

export type StrategyRows = z.infer<typeof strategyRows>;
export const strategyBackupTables = [
  "strategy_requests",
  "strategy_request_contributors",
  "strategy_proposals",
  "strategy_request_blocks",
  "strategy_request_deletions",
  "strategy_write_budget",
] as const satisfies readonly (keyof StrategyRows)[];
export const strategyReceiptTables = [
  "strategy_commands",
  "strategy_command_counts",
] as const;
export const strategyTables = [
  ...strategyBackupTables,
  ...strategyReceiptTables,
];

export const strategyInventory = z.strictObject({
  requests: z.array(
    z.strictObject({
      id: digest,
      linkGeneration: positive,
      linkNamespace: z.uuid(),
      tokenDigest: digest,
      status: requestState,
    }),
  ),
  deletedRequests: z.array(digest),
  withdrawnProposals: z.array(digest),
  moderation: z.array(
    z.strictObject({
      subject: digest,
      request: digest,
      state: z.enum(["hidden", "blocked"]),
    }),
  ),
});

export function cutDigest(dump: Record<string, unknown[]>): string {
  return hashRecoveryId(
    canonicalJson(
      Object.fromEntries(
        Object.entries(dump).map(([table, rows]) => [
          table,
          rows.map(canonicalJson).sort(),
        ]),
      ),
    ),
  );
}

export function verifyStrategyRows(
  rows: StrategyRows,
  activated: boolean,
  deletedAccounts: Set<string>,
) {
  if (!activated && Object.values(rows).some((table) => table.length))
    throw new Error("Strategy rows exist before activation");
  const unique = (keys: string[]) => {
    if (new Set(keys).size !== keys.length)
      throw new Error("Duplicate strategy record");
  };
  unique(rows.strategy_requests.map((row) => row.id));
  unique(rows.strategy_requests.map((row) => row.token_digest));
  unique(
    rows.strategy_request_contributors.map((row) =>
      contributorKey(row.request_id, row.contributor_id),
    ),
  );
  unique(
    rows.strategy_request_contributors.map((row) =>
      JSON.stringify([row.request_id, row.handle]),
    ),
  );
  unique(rows.strategy_proposals.map((row) => row.id));
  unique(
    rows.strategy_request_blocks.map((row) =>
      contributorKey(row.request_id, row.contributor_id),
    ),
  );
  unique(rows.strategy_request_deletions.map((row) => row.request_digest));
  unique(
    rows.strategy_write_budget.map((row) =>
      JSON.stringify([row.owner_id, row.day, row.kind]),
    ),
  );
  const requests = new Map(rows.strategy_requests.map((row) => [row.id, row]));
  const contributors = new Set(
    rows.strategy_request_contributors.map((row) =>
      contributorKey(row.request_id, row.contributor_id),
    ),
  );
  const deletedRequests = new Set(
    rows.strategy_request_deletions.map((row) => row.request_digest),
  );
  if (
    rows.strategy_requests.some(
      (row) =>
        deletedRequests.has(hashRecoveryId(row.id)) ||
        deletedAccounts.has(hashRecoveryId(row.owner_id)) ||
        (row.status === "closed") !== (row.closed_at !== null),
    ) ||
    rows.strategy_write_budget.some((row) =>
      deletedAccounts.has(hashRecoveryId(row.owner_id)),
    ) ||
    rows.strategy_request_contributors.some(
      (row) =>
        (requests.get(row.request_id)?.next_handle ?? 0) <= row.handle ||
        deletedAccounts.has(hashRecoveryId(row.contributor_id)),
    ) ||
    [...rows.strategy_proposals, ...rows.strategy_request_blocks].some(
      (row) =>
        !contributors.has(contributorKey(row.request_id, row.contributor_id)),
    ) ||
    rows.strategy_proposals.some((row) =>
      row.state === "withdrawn"
        ? canonicalJson(row.content) !== '{"version":1,"withdrawn":true}'
        : row.content.version !== 1 || "withdrawn" in row.content,
    )
  )
    throw new Error("Invalid strategy recovery inventory");
}

export function strategyCutInventory(rows: StrategyRows) {
  const sorted = <T>(items: T[]) =>
    items.sort((a, b) =>
      canonicalJson(a) < canonicalJson(b)
        ? -1
        : canonicalJson(a) === canonicalJson(b)
          ? 0
          : 1,
    );
  return {
    requests: sorted(
      rows.strategy_requests.map((row) => ({
        id: hashRecoveryId(row.id),
        linkGeneration: row.link_generation,
        linkNamespace: row.link_namespace,
        tokenDigest: row.token_digest,
        status: row.status,
      })),
    ),
    deletedRequests: rows.strategy_request_deletions
      .map((row) => row.request_digest)
      .sort(),
    withdrawnProposals: rows.strategy_proposals
      .filter((row) => row.state === "withdrawn")
      .map((row) => hashRecoveryId(row.id))
      .sort(),
    moderation: sorted([
      ...rows.strategy_proposals
        .filter((row) => row.hidden)
        .map((row) => ({
          request: hashRecoveryId(row.request_id),
          subject: hashRecoveryId(row.id),
          state: "hidden",
        })),
      ...rows.strategy_request_blocks.map((row) => ({
        request: hashRecoveryId(row.request_id),
        subject: hashRecoveryId(row.contributor_id),
        state: "blocked",
      })),
    ]),
  };
}
