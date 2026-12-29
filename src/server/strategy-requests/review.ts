import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CollectionTransaction } from "../db/collection.ts";
import type {
  ProposalFilter,
  ReviewCommand,
} from "../../features/strategy-requests/review-api.ts";
import { limits } from "../../features/strategy-requests/limits.ts";
import { proposalOriginParts } from "../../features/strategy-requests/save.ts";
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
        requester_saved_at, created_at, updated_at, guest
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
      guest: row.guest === true,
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
      sql`select handle, alias, alias_history, blocked, blocked_at, proposals, first_seen_at,
          guest from edenforge.strategy_request_roster(${requestId}::uuid)`,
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
      guest: row.guest === true,
    })),
  };
}

/**
 * The saved marker names a revision this account copied (P9b): a copy of it in the account's Cloud teams, or the
 * tombstone its deletion left. Both rows carry the revision's origin and are readable only by their own account
 * (RLS), and one statement reads them, so a copy deleted meanwhile is still found by its tombstone. A marker never
 * needs the team to still exist: a deleted copy was still a copy.
 */
async function copied(
  tx: CollectionTransaction,
  account: string,
  operation: { requestId: string; proposalId: string; revision: number },
) {
  const origin = createHash("sha256")
    .update(
      JSON.stringify(
        proposalOriginParts(
          operation.requestId,
          operation.proposalId,
          operation.revision,
        ),
      ),
    )
    .digest("hex");
  const [row] = (
    await tx.execute(
      sql`select exists(select 1 from edenforge.teams where user_id=${account} and origin=${origin})
          or exists(select 1 from edenforge.team_deletions where user_id=${account} and origin=${origin}) as copied`,
    )
  ).rows;
  return row?.copied === true;
}

/**
 * Run one requester moderation or marker command.
 *
 * Hiding, restoring, blocking and unblocking go through the merged
 * `strategy_request_command`, so they keep its receipts, expected revisions,
 * quotas and recovery fencing. Moderation of an identity names the stable
 * handle: the account it stands for is resolved inside the command, after the
 * receipt has settled, so the command replays even once that row is gone and no
 * account identifier is ever read, sent or stored in a result. The two markers
 * go through `strategy_marker_command`, which never lets a watermark move
 * backwards and refuses a revision the proposal has not reached.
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

  if (operation.kind === "save" && !(await copied(tx, account, operation)))
    return fail("copy-missing", 409);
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
      : { handle: operation.handle };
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

/**
 * The one proposal a Save to my teams copy may be made from (P9b).
 *
 * Read inside the copy's own transaction, after the team command's recovery
 * fence, account lock and library lock, as a single statement: what it returns
 * is the proposal as committed when the copy is decided, never what a client
 * read earlier. Ownership comes from the session's account (`strategy_actor`),
 * and the request and proposal must belong together.
 *
 * Hiding and blocking are enforced by the database's own row policy, which only
 * shows a requester a proposal that is neither hidden nor of a blocked identity;
 * excluding a proposal written by the requester's own account keeps the
 * policy's author branch from ever applying, and the block is checked again
 * explicitly. A row that does not come back is reported the same way whether it
 * is missing, another account's, hidden, blocked or of another request, so
 * nothing about a proposal leaks to anyone who may not copy it.
 */
export async function savableProposal(
  tx: CollectionTransaction,
  account: string,
  requestId: string,
  proposalId: string,
) {
  const generation = await strategyState(tx, account);
  const [row] = (
    await tx.execute(
      sql`select p.content, p.revision, p.state
        from edenforge.strategy_proposals p
        join edenforge.strategy_requests r on r.id=p.request_id
        where p.id=${proposalId}::uuid and p.request_id=${requestId}::uuid
          and r.owner_id=(select edenforge.strategy_actor())
          and p.contributor_id<>r.owner_id
          and not exists (select 1 from edenforge.strategy_request_blocks b
            where (b.request_id,b.contributor_id)=(p.request_id,p.contributor_id))`,
    )
  ).rows;
  return {
    generation,
    proposal: row
      ? {
          content: row.content as unknown,
          revision: Number(row.revision),
          state: String(row.state),
        }
      : null,
  };
}
