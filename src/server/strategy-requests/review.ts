import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CollectionTransaction } from "../db/collection.ts";
import type {
  ProposalFilter,
  ReviewCommand,
} from "../../features/strategy-requests/review-api.ts";
import { limits } from "../../features/strategy-requests/limits.ts";
import {
  commandFailure,
  fail,
  isoOf,
  ownedRequestSummary,
  strategyState,
} from "./service.ts";

/** The database's own caps, repeated here only to describe them to the client. */
export const activeProposalLimit = 40;
export const perContributorProposalLimit = 3;
/** One page of proposals or contributions; the database applies the same bound. */
export const proposalPageSize = 40;

/**
 * The proposals of one of the requester's own requests.
 *
 * Every filter is answered by `strategy_request_proposals`, so hiding and
 * blocking are applied in the database: `all` and `new` cannot be asked for a
 * hidden proposal or one of a blocked identity at all, and only `hidden`
 * returns them. The author's account never reaches this function; the stable
 * per-request handle does.
 */
export async function strategyRequestProposals(
  tx: CollectionTransaction,
  account: string,
  requestId: string,
  filter: ProposalFilter = "all",
  before?: string,
) {
  const generation = await strategyState(tx, account);
  const request = await ownedRequestSummary(tx, account, requestId);
  const rows = (
    await tx.execute(
      sql`select proposal_id, handle, alias, content, snapshot_version, revision, state,
        hidden, blocked, requester_seen_revision, requester_saved_revision,
        requester_saved_at, created_at, updated_at
      from edenforge.strategy_request_proposals(${requestId}::uuid, ${filter},
        ${before ?? null}::uuid)`,
    )
  ).rows;
  const proposals = rows.map((row) => {
    const revision = Number(row.revision);
    const seenRevision = Number(row.requester_seen_revision);
    const snapshotVersion = Number(row.snapshot_version);
    return {
      proposalId: z.uuid().parse(row.proposal_id),
      handle: Number(row.handle),
      alias: String(row.alias),
      content: row.content,
      snapshotVersion,
      revision,
      state: String(row.state) as "active" | "withdrawn",
      earlierSnapshot: snapshotVersion < request.snapshotVersion,
      unread: row.state === "active" && revision > seenRevision,
      seenRevision,
      savedRevision:
        row.requester_saved_revision === null
          ? null
          : Number(row.requester_saved_revision),
      savedAt:
        row.requester_saved_at === null ? null : isoOf(row.requester_saved_at),
      hidden: row.hidden === true,
      blocked: row.blocked === true,
      createdAt: isoOf(row.created_at),
      updatedAt: isoOf(row.updated_at),
    };
  });
  return {
    generation,
    requestId: request.id,
    revision: request.revision,
    snapshotVersion: request.snapshotVersion,
    filter,
    proposals,
    nextBefore:
      proposals.length === proposalPageSize
        ? proposals[proposals.length - 1].proposalId
        : null,
    activeLimit: activeProposalLimit,
    perContributorLimit: perContributorProposalLimit,
  };
}

/** The moderation roster of one request: handles, aliases and blocks. */
export async function strategyRequestContributors(
  tx: CollectionTransaction,
  account: string,
  requestId: string,
) {
  const generation = await strategyState(tx, account);
  const request = await ownedRequestSummary(tx, account, requestId);
  const rows = (
    await tx.execute(
      sql`select handle, alias, alias_history, blocked, blocked_at, proposals, first_seen_at
        from edenforge.strategy_request_roster(${requestId}::uuid)`,
    )
  ).rows;
  return {
    generation,
    requestId: request.id,
    revision: request.revision,
    contributors: rows.map((row) => ({
      handle: Number(row.handle),
      alias: row.alias === null ? null : String(row.alias),
      aliasHistory: z
        .array(z.string().max(limits.alias))
        .max(3)
        .parse(row.alias_history),
      blocked: row.blocked === true,
      blockedAt: row.blocked_at === null ? null : isoOf(row.blocked_at),
      proposals: Number(row.proposals),
      firstSeenAt: isoOf(row.first_seen_at),
    })),
  };
}

/**
 * The account a handle stands for, resolved on the server.
 *
 * Moderation follows identity, never alias, but the identity itself is never
 * put on the wire: the client names a handle and the server turns it into the
 * account the merged block command expects. The mapping is fixed for the life
 * of the request, so a command's fingerprint stays stable.
 */
async function contributorOfHandle(
  tx: CollectionTransaction,
  requestId: string,
  handle: number,
) {
  const rows = (
    await tx.execute(
      sql`select c.contributor_id from edenforge.strategy_request_contributors c
        where c.request_id=${requestId}::uuid and c.handle=${handle}`,
    )
  ).rows;
  if (!rows.length) return fail("contributor-unavailable", 404);
  return String(rows[0].contributor_id);
}

/**
 * Run one requester moderation or marker command.
 *
 * Hiding, restoring, blocking and unblocking go through the merged
 * `strategy_request_command`, so they keep its receipts, expected revisions,
 * quotas and recovery fencing. The two markers go through
 * `strategy_marker_command`, which never lets a watermark move backwards.
 */
export async function runReviewCommand(
  tx: CollectionTransaction,
  account: string,
  command: ReviewCommand,
) {
  const generation = await strategyState(tx, account);
  if (command.generation !== generation) return fail("stale-generation", 409);
  const operation = command.operation;
  const requestId = operation.requestId;

  if (operation.kind === "seen" || operation.kind === "save") {
    let result: Record<string, unknown>;
    try {
      result = (
        await tx.execute(
          sql`select edenforge.strategy_marker_command(${generation}::uuid,
            ${command.commandId}::uuid, ${operation.kind}, ${requestId}::uuid,
            ${operation.proposalId}::uuid, ${operation.revision}::integer,
            ${"{}"}::jsonb) as result`,
        )
      ).rows[0].result as Record<string, unknown>;
    } catch (error) {
      return commandFailure(error);
    }
    return {
      kind: operation.kind,
      generation,
      commandId: command.commandId,
      requestId: z.uuid().parse(result.requestId),
      proposalId: z.uuid().parse(result.proposalId),
      revision: Number(result.revision),
      seenRevision: Number(result.seenRevision),
      savedRevision:
        result.savedRevision === null ? null : Number(result.savedRevision),
      savedAt: result.savedAt === null ? null : isoOf(result.savedAt),
      changed: result.changed === true,
    };
  }

  const input =
    operation.kind === "hide" || operation.kind === "restore"
      ? { proposalId: operation.proposalId }
      : {
          contributorId: await contributorOfHandle(
            tx,
            requestId,
            operation.handle,
          ),
        };
  let result: Record<string, unknown>;
  try {
    result = (
      await tx.execute(
        sql`select edenforge.strategy_request_command(${generation}::uuid,
          ${command.commandId}::uuid, ${operation.kind}, ${requestId}::uuid,
          ${operation.expectedRevision}::integer,
          ${JSON.stringify(input)}::jsonb) as result`,
      )
    ).rows[0].result as Record<string, unknown>;
  } catch (error) {
    return commandFailure(error);
  }
  return {
    kind: operation.kind,
    generation,
    commandId: command.commandId,
    requestId: z.uuid().parse(result.requestId),
    revision: Number(result.revision),
    snapshotVersion: Number(result.snapshotVersion),
    linkGeneration: Number(result.linkGeneration),
  };
}
