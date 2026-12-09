import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CollectionTransaction } from "../db/collection.ts";
import {
  proposalEnvelopeSchema,
  normalizeProposalDraft,
} from "../../features/strategy-requests/schema.ts";
import {
  aliasSchema,
  type Contribution,
  type ContributorCommand,
} from "../../features/strategy-requests/contributor-api.ts";
import { limits } from "../../features/strategy-requests/limits.ts";
import { commandFailure, fail, isoOf, strategyState } from "./service.ts";
import { requestTokenDigest } from "./crypto.ts";

/** The database's own per-contributor cap, repeated only to describe it. */
export const contributorProposalLimit = 3;

/**
 * Run a command against the database and, when it refuses, attach the one
 * number the approved contract says the client needs to recover.
 *
 * The call runs inside a savepoint so a refusal does not poison the
 * transaction: the follow-up read that supplies `currentVersion` or
 * `currentRevision` is made through the author's own read model, under the same
 * authorization, and only after the refusal.
 */
async function withConflictDetail<T>(
  tx: CollectionTransaction,
  work: (inner: CollectionTransaction) => Promise<T>,
  detail: (code: string) => Promise<Record<string, unknown> | undefined>,
) {
  try {
    return await tx.transaction((inner) => work(inner));
  } catch (error) {
    try {
      commandFailure(error);
    } catch (mapped) {
      const code =
        mapped instanceof Error
          ? (mapped as { code?: string }).code
          : undefined;
      if (code === "snapshot-stale" || code === "proposal-conflict") {
        const extra = await detail(code);
        if (extra) return fail(code, 409, extra);
      }
      throw mapped;
    }
    throw error;
  }
}

const contributionColumns = sql`proposal_id, request_id, request_title, request_status,
  request_snapshot_version, request_expires_at, handle, alias, content,
  snapshot_version, revision, state, status, created_at, updated_at`;

const contributionOf = (row: Record<string, unknown>) => {
  const requestSnapshotVersion = Number(row.request_snapshot_version);
  const snapshotVersion = Number(row.snapshot_version);
  const requestStatus = String(row.request_status) as
    "open" | "closed" | "expired";
  const state = String(row.state) as "active" | "withdrawn";
  return {
    proposalId: z.uuid().parse(row.proposal_id),
    requestId: z.uuid().parse(row.request_id),
    requestTitle: String(row.request_title),
    requestStatus,
    requestSnapshotVersion,
    requestExpiresAt: isoOf(row.request_expires_at),
    handle: Number(row.handle),
    alias: String(row.alias),
    content: row.content,
    snapshotVersion,
    revision: Number(row.revision),
    state,
    status: String(row.status) as
      | "active"
      | "not-shown"
      | "withdrawn"
      | "request-closed"
      | "request-expired"
      | "request-unavailable",
    earlierSnapshot: snapshotVersion < requestSnapshotVersion,
    // A withdrawal is irreversible and a closed or expired request is
    // read-only, so neither offers an edit. Being hidden or blocked is
    // deliberately not visible here and never changes this answer.
    editable: state === "active" && requestStatus === "open",
    createdAt: isoOf(row.created_at),
    updatedAt: isoOf(row.updated_at),
  };
};

/**
 * The author's own proposals, across every request they have contributed to.
 *
 * It is keyed by account and proposal, never by a link, so it keeps working
 * after a link is replaced, and it names no requester and no account.
 */
export async function strategyContributions(
  tx: CollectionTransaction,
  account: string,
  before?: string,
) {
  const generation = await strategyState(tx, account);
  const rows = (
    await tx.execute(
      sql`select ${contributionColumns} from edenforge.strategy_contributions(
        ${before ?? null}::uuid, null::uuid)`,
    )
  ).rows;
  const contributions = rows.map(contributionOf);
  return {
    generation,
    contributions,
    nextBefore:
      contributions.length === 40
        ? contributions[contributions.length - 1].proposalId
        : null,
    perRequestLimit: contributorProposalLimit,
  };
}

/**
 * The one request snapshot an author may read to resume and rebase their own
 * proposal.
 *
 * Authorization comes from the proposal, so this keeps working after the
 * requester replaces the link and without the author ever holding the new one.
 * The database decides what is disclosed: the current snapshot only, only while
 * the request can still take an edit, and never the snapshot history, the
 * requester, another contributor or any capability material. Being hidden or
 * blocked does not change the answer, so neither can be inferred from it.
 */
export async function strategyContributionSnapshot(
  tx: CollectionTransaction,
  account: string,
  proposalId: string,
) {
  const generation = await strategyState(tx, account);
  const row = (
    await tx.execute(
      sql`select edenforge.strategy_contribution_snapshot(${proposalId}::uuid) as view`,
    )
  ).rows[0]?.view as Record<string, unknown> | null;
  if (!row) return fail("proposal-unavailable", 404);
  const requestStatus = String(row.requestStatus) as
    "open" | "closed" | "expired";
  const state = String(row.state) as "active" | "withdrawn";
  const snapshotVersion = Number(row.snapshotVersion);
  const requestSnapshotVersion = Number(row.requestSnapshotVersion);
  const editable = state === "active" && requestStatus === "open";
  return {
    generation,
    proposalId: z.uuid().parse(row.proposalId),
    requestId: z.uuid().parse(row.requestId),
    requestTitle: String(row.requestTitle),
    requestStatus,
    requestExpiresAt: isoOf(row.requestExpiresAt),
    requestSnapshotVersion,
    handle: Number(row.handle),
    alias: String(row.alias),
    content: row.content,
    snapshotVersion,
    revision: Number(row.revision),
    state,
    status: String(row.status) as Contribution["status"],
    earlierSnapshot: snapshotVersion < requestSnapshotVersion,
    editable,
    createdAt: isoOf(row.createdAt),
    updatedAt: isoOf(row.updatedAt),
    // The database omits the request material unless it disclosed it, so an
    // uneditable proposal cannot carry a snapshot by accident.
    request:
      editable && "snapshot" in row
        ? {
            description:
              row.description === null ? null : String(row.description),
            constraints: row.constraints,
            videos: row.videos,
            snapshot: row.snapshot,
          }
        : null,
  };
}

/** One of the author's own proposals, used to explain a refusal. */
async function contribution(
  tx: CollectionTransaction,
  proposalId: string,
): Promise<Record<string, unknown> | undefined> {
  const rows = (
    await tx.execute(
      sql`select ${contributionColumns} from edenforge.strategy_contributions(
        null::uuid, ${proposalId}::uuid)`,
    )
  ).rows;
  return rows[0];
}

/**
 * Run one contributor command.
 *
 * Fresh session, account pinning and the recovery generation are settled before
 * this point; every other rule — the link capability, request status and
 * expiry, the current snapshot version, the proposal revision, ownership of the
 * proposal, blocks, the per-request and per-contributor caps, the daily
 * proposal budget, receipts and their original results — lives in
 * `strategy_proposal_command`. This function only decides what the command says.
 */
export async function runContributorCommand(
  tx: CollectionTransaction,
  account: string,
  command: ContributorCommand,
) {
  const generation = await strategyState(tx, account);
  if (command.generation !== generation) return fail("stale-generation", 409);
  const operation = command.operation;
  const requestId = operation.requestId;
  const proposalId = operation.proposalId;
  let digest: string | null = null;
  let expectedRevision: number | null = null;
  let input: Record<string, unknown> = {};

  if (operation.kind === "withdraw") {
    expectedRevision = operation.expectedRevision;
  } else {
    // Client input only: the envelope the author built, normalized the way the
    // approved contract says a draft is saved, then validated in full.
    const draft = normalizeProposalDraft(operation.content);
    const parsed = proposalEnvelopeSchema.safeParse(draft);
    if (!parsed.success)
      return fail(
        JSON.stringify(parsed.error.issues).includes("Payload too large")
          ? "payload-too-large"
          : "invalid-input",
        400,
      );
    input = {
      alias: aliasSchema.parse(operation.alias),
      expectedSnapshotVersion: operation.expectedSnapshotVersion,
      content: parsed.data,
    };
    if (operation.kind === "submit") {
      try {
        digest = requestTokenDigest(operation.token);
      } catch {
        return fail("request-unavailable", 404);
      }
    } else expectedRevision = operation.expectedRevision;
  }

  const result = await withConflictDetail(
    tx,
    async (inner) =>
      (
        await inner.execute(
          sql`select edenforge.strategy_proposal_command(${generation}::uuid,
            ${command.commandId}::uuid, ${operation.kind}, ${requestId}::uuid,
            ${digest}::text, ${proposalId}::uuid, ${expectedRevision}::integer,
            ${JSON.stringify(input)}::jsonb) as result`,
        )
      ).rows[0].result as Record<string, unknown>,
    async (code) => {
      if (operation.kind === "submit") {
        // The author holds the link, so the version it resolves to is already
        // theirs to read; nothing else about the request is revealed.
        const row = (
          await tx.execute(
            sql`select edenforge.resolve_strategy_request(${digest}) as request`,
          )
        ).rows[0]?.request as Record<string, unknown> | null;
        return row && row.status === "open"
          ? { currentVersion: Number(row.snapshotVersion) }
          : undefined;
      }
      const row = await contribution(tx, proposalId);
      if (!row) return undefined;
      return code === "snapshot-stale"
        ? { currentVersion: Number(row.request_snapshot_version) }
        : { currentRevision: Number(row.revision) };
    },
  );

  return {
    generation,
    commandId: command.commandId,
    requestId: z.uuid().parse(result.requestId),
    proposalId: z.uuid().parse(result.proposalId),
    handle: Number(result.handle),
    revision: Number(result.revision),
    snapshotVersion: Number(result.snapshotVersion),
    state: String(result.state) as "active" | "withdrawn",
    changed: result.changed === true,
  };
}

export const contributorLimits = {
  proposals: contributorProposalLimit,
  alias: limits.alias,
  envelopeBytes: limits.proposalBytes,
} as const;
