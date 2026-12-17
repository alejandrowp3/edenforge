import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import publicCatalog from "../../../public/data/characters.v1.json" with { type: "json" };
import { catalogSchema } from "../../features/catalog/schema.ts";
import {
  maxTeamBytes,
  teamCommandFutureMs,
  teamCommandTime,
  teamCommandWindowMs,
  teamReceiptLimit,
  teamDeletionReserve,
  type CloudTeamEdit,
  type TeamCommand,
} from "../../features/team-builder/cloud-contract.ts";
import { maxGuestTeams } from "../../features/team-builder/library.ts";
import { teamSchema, type Team } from "../../features/team-builder/model.ts";
import {
  assignCharacter,
  createTeam,
  duplicateTeam,
  editAssignmentBuild,
  editAssignmentNotes,
  editSlotIntent,
  editTeam,
  moveCharacter,
  moveSidekick,
  removeCharacter,
  replaceStyle,
  setSidekick,
} from "../../features/team-builder/operations.ts";
import { copyPublicTeam } from "../../features/team-sharing/copy.ts";
import { readProposalEnvelope } from "../../features/strategy-requests/schema.ts";
import {
  proposalOriginParts,
  proposalTeam,
} from "../../features/strategy-requests/save.ts";
import { resolveTeamShare } from "../team-sharing/service.ts";
import { savableProposal } from "../strategy-requests/review.ts";
import { StrategyFailure } from "../strategy-requests/service.ts";
import type { CollectionTransaction } from "./collection.ts";

export class TeamFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: object;
  constructor(status: number, code: string, detail?: object) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

import { teamFenceLock } from "./account-lifecycle.ts";
const forms = new Map(
  catalogSchema.parse(publicCatalog).forms.map((form) => [form.id, form]),
);
type TeamRow = {
  team_id: string;
  revision: number;
  team: Team;
  origin: string | null;
};
type Acknowledgment = {
  teams?: { teamId: string; revision: number; sourceId?: string }[];
  deleted?: string;
  /** import-proposal: a new copy, or the copy this account already holds of that revision. */
  copy?: "created" | "existing";
};
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}
const fingerprint = (team: Team) =>
  hash(
    canonical({
      ...team,
      id: undefined,
      slots: team.slots.map((slot) => ({
        ...slot,
        assignment: slot.assignment
          ? { ...slot.assignment, id: undefined }
          : null,
      })),
    }),
  );

function apply(team: Team, edit: CloudTeamEdit) {
  switch (edit.kind) {
    case "details": {
      const { details } = edit;
      return editTeam(team, {
        name: details.name,
        ...("purpose" in details
          ? { purpose: details.purpose ?? undefined }
          : {}),
        ...("strategyNotes" in details
          ? { strategyNotes: details.strategyNotes ?? undefined }
          : {}),
      });
    }
    case "assign":
      if (!forms.has(edit.formId) && edit.expected?.formId !== edit.formId)
        throw new Error("Unavailable form");
      return assignCharacter(
        team,
        edit.position,
        { id: randomUUID(), formId: edit.formId, notes: edit.notes },
        edit.expected,
        forms,
      );
    case "style":
      return replaceStyle(
        team,
        edit.position,
        edit.expected,
        edit.formId,
        forms,
      );
    case "remove":
      return removeCharacter(team, edit.position, edit.expected);
    case "notes":
      return editAssignmentNotes(
        team,
        edit.position,
        edit.expected,
        edit.notes,
      );
    case "build":
      return editAssignmentBuild(
        team,
        edit.position,
        edit.expected,
        edit.build,
      );
    case "intent":
      return editSlotIntent(team, edit.position, edit.intent);
    case "move":
      return moveCharacter(
        team,
        edit.from,
        edit.to,
        edit.method,
        edit.expected,
      );
    case "sidekick":
      return setSidekick(team, edit.position, edit.reference, edit.expected);
    case "moveSidekick":
      return moveSidekick(
        team,
        edit.from,
        edit.expectedFrom,
        edit.expectedTo,
        edit.method,
      );
  }
}

async function control(tx: CollectionTransaction) {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`);
  const [row] = (
    await tx.execute(
      sql`select generation, state from edenforge.cloud_team_control`,
    )
  ).rows;
  if (row?.state !== "ready") throw new TeamFailure(503, "teams-unavailable");
  return String(row.generation);
}
export async function readTeams(tx: CollectionTransaction, user: string) {
  const generation = await control(tx);
  const rows = (
    await tx.execute(
      sql`select team, revision from edenforge.teams where user_id=${user} order by updated_at desc,team_id limit ${maxGuestTeams + 1}`,
    )
  ).rows;
  if (rows.length > maxGuestTeams)
    throw new TeamFailure(503, "library-integrity");
  return {
    generation,
    teams: rows.map((row) => ({
      team: teamSchema.parse(row.team),
      revision: Number(row.revision),
    })),
  };
}
async function admit(tx: CollectionTransaction, id: string) {
  const issued = teamCommandTime(id);
  const expires = issued + teamCommandWindowMs;
  const [row] = (
    await tx.execute(
      sql`select floor(extract(epoch from clock_timestamp()) * 1000) as now`,
    )
  ).rows;
  const now = Number(row.now);
  if (issued > now + teamCommandFutureMs || expires <= now)
    throw new TeamFailure(409, "command-outside-window");
  return new Date(expires).toISOString();
}
function teamPayload(team: Team) {
  const payload = JSON.stringify(team);
  if (
    Buffer.byteLength(payload) > maxTeamBytes - 4096 ||
    payload.includes("\\u0000")
  )
    throw new TeamFailure(413, "team-size");
  return payload;
}

async function insertTeam(
  tx: CollectionTransaction,
  user: string,
  team: Team,
  origin: string | null = null,
) {
  const payload = teamPayload(team);
  await tx.execute(
    sql`insert into edenforge.teams(user_id,team_id,revision,team,origin) values (${user},${team.id}::uuid,1,${payload}::jsonb,${origin})`,
  );
  return { teamId: team.id, revision: 1 };
}

/** The origin a copy of one proposal revision is filed under; see `proposalOriginParts`. */
export const proposalOrigin = (
  requestId: string,
  proposalId: string,
  revision: number,
) => hash(proposalOriginParts(requestId, proposalId, revision));
/**
 * What a requester confirms to copy again a revision whose earlier copies they deleted. It names every one of
 * those deletions (their team ids, in order), so it acknowledges exactly the deletions the requester was shown:
 * once another copy is made and deleted, an earlier confirmation no longer matches and a new decision is asked for.
 */
export const proposalConfirmation = (
  user: string,
  origin: string,
  deleted: readonly string[],
) => hash(["strategy-proposal-again", user, origin, ...deleted]);

/**
 * Save to my teams (P9b). Runs under the recovery fence, the account lock and this account's library lock, so
 * two saves of one revision, by retry or from two tabs, are decided one after the other.
 *
 * A copy this account already holds of the revision is returned as it is, whatever has happened to the proposal
 * since: that recovers a completed copy and authorizes nothing new. A new copy is authorized only by the
 * proposal as read here, in this transaction (`savableProposal`): the requester's own request, the exact revision
 * asked for, active, neither hidden nor blocked. The team is built from that server-side content alone.
 */
async function importProposal(
  tx: CollectionTransaction,
  user: string,
  op: Extract<TeamCommand["operation"], { kind: "import-proposal" }>,
): Promise<Acknowledgment> {
  if (process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT !== "1")
    throw new TeamFailure(503, "strategy-requests-unavailable");
  const origin = proposalOrigin(op.requestId, op.proposalId, op.revision);
  const [kept] = (
    await tx.execute(
      sql`select team_id, revision from edenforge.teams where user_id=${user} and origin=${origin} order by team_id limit 1`,
    )
  ).rows;
  if (kept)
    return {
      copy: "existing",
      teams: [
        { teamId: String(kept.team_id), revision: Number(kept.revision) },
      ],
    };
  let read: Awaited<ReturnType<typeof savableProposal>>;
  try {
    read = await savableProposal(tx, user, op.requestId, op.proposalId);
  } catch (error) {
    if (error instanceof StrategyFailure)
      throw new TeamFailure(error.status, error.code);
    throw error;
  }
  const { proposal } = read;
  if (!proposal || proposal.state !== "active")
    throw new TeamFailure(404, "proposal-unavailable");
  if (proposal.revision !== op.revision)
    throw new TeamFailure(409, "proposal-conflict");
  const envelope = readProposalEnvelope(proposal.content);
  if (envelope.status !== "supported")
    throw new TeamFailure(409, "proposal-unsupported");
  // A deleted copy is never brought back silently. The confirmation is bound to every deletion of this revision's
  // copies, read here under the library lock, so it answers only for the deletions the requester was shown.
  const deleted = (
    await tx.execute(
      sql`select team_id::text as team_id from edenforge.team_deletions where user_id=${user} and origin=${origin} order by team_id`,
    )
  ).rows.map((row) => String(row.team_id));
  if (deleted.length > 0) {
    const confirmation = proposalConfirmation(user, origin, deleted);
    if (op.confirmation !== confirmation)
      throw new TeamFailure(409, "copy-confirmation", {
        confirmation,
        findings: [{ previous: true }],
      });
  }
  const [row] = (
    await tx.execute(
      sql`select count(*) as count from edenforge.teams where user_id=${user}`,
    )
  ).rows;
  if (Number(row.count) + 1 > maxGuestTeams)
    throw new TeamFailure(409, "team-capacity");
  return {
    copy: "created",
    teams: [
      await insertTeam(
        tx,
        user,
        proposalTeam(envelope.value, randomUUID),
        origin,
      ),
    ],
  };
}
const copy = (team: Team, name?: string) =>
  duplicateTeam(
    team,
    randomUUID(),
    new Map(
      team.slots.flatMap(({ assignment }) =>
        assignment ? [[assignment.id, randomUUID()] as const] : [],
      ),
    ),
    name,
  );

async function execute(
  tx: CollectionTransaction,
  user: string,
  op: TeamCommand["operation"],
): Promise<Acknowledgment> {
  if (op.kind !== "edit") {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${user},983043))`,
    );
  }
  if (op.kind === "import-proposal") return importProposal(tx, user, op);
  if (op.kind === "import-share") {
    if (process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT !== "1")
      throw new TeamFailure(503, "team-sharing-unavailable");
    // Resolved here, under the recovery fence and the owner and share locks, so a revocation, expiry or
    // purge ordered before this transaction can never produce a copy.
    const shared = await resolveTeamShare(tx, op.token);
    if (!shared) throw new TeamFailure(404, "share-unavailable");
    const [row] = (
      await tx.execute(
        sql`select count(*) as count from edenforge.teams where user_id=${user}`,
      )
    ).rows;
    if (Number(row.count) + 1 > maxGuestTeams)
      throw new TeamFailure(409, "team-capacity");
    return {
      teams: [
        await insertTeam(
          tx,
          user,
          copyPublicTeam(shared.projection, randomUUID),
        ),
      ],
    };
  }
  if (
    op.kind === "create" ||
    op.kind === "duplicate" ||
    op.kind === "copy-guest"
  ) {
    const [row] = (
      await tx.execute(
        sql`select count(*) as count from edenforge.teams where user_id=${user}`,
      )
    ).rows;
    if (
      Number(row.count) + (op.kind === "copy-guest" ? op.teams.length : 1) >
      maxGuestTeams
    )
      throw new TeamFailure(409, "team-capacity");
  }
  if (op.kind === "create")
    return {
      teams: [await insertTeam(tx, user, createTeam(randomUUID(), op.name))],
    };
  if (op.kind === "copy-guest") {
    if (new Set(op.teams.map(({ team }) => team.id)).size !== op.teams.length)
      throw new TeamFailure(400, "duplicate-source-id");
    const rows = (
      await tx.execute(
        sql`select team_id,team,origin from edenforge.teams where user_id=${user} order by team_id for share`,
      )
    ).rows as TeamRow[];
    const deleted = (
      await tx.execute(
        sql`select distinct origin from edenforge.team_deletions where user_id=${user} and origin in (select jsonb_array_elements_text(${JSON.stringify(op.teams.map(({ team }) => hash([op.libraryId, team.id])))}::jsonb))`,
      )
    ).rows;
    const existing = rows.map((row) => ({
      id: row.team_id,
      origin: row.origin,
      content: fingerprint(teamSchema.parse(row.team)),
    }));
    const seen = new Set(existing.map((row) => row.content));
    const findings = op.teams.flatMap(({ team }) => {
      const origin = hash([op.libraryId, team.id]);
      const content = fingerprint(team);
      const matches = existing
        .filter((row) => row.origin === origin || row.content === content)
        .map((row) => row.id);
      const previous = deleted.some((row) => row.origin === origin);
      const duplicate = seen.has(content);
      seen.add(content);
      return matches.length || previous || duplicate
        ? [{ sourceId: team.id, matches, previous, duplicate }]
        : [];
    });
    const confirmation = hash(
      canonical([user, op.libraryId, op.teams, findings]),
    );
    if (findings.length && op.confirmation !== confirmation)
      throw new TeamFailure(409, "copy-confirmation", {
        confirmation,
        findings,
      });
    const copies = op.teams.map(({ team }) => {
      const cloned = copy(team);
      teamPayload(cloned);
      return {
        team_id: cloned.id,
        team: cloned,
        origin: hash([op.libraryId, team.id]),
        sourceId: team.id,
      };
    });
    await tx.execute(sql`insert into edenforge.teams (user_id,team_id,revision,team,origin)
      select ${user}, batch.team_id,1,batch.team,batch.origin
      from jsonb_to_recordset(${JSON.stringify(copies)}::jsonb) as batch(team_id uuid,team jsonb,origin text)`);
    return {
      teams: copies.map(({ team_id, sourceId }) => ({
        teamId: team_id,
        sourceId,
        revision: 1,
      })),
    };
  }
  const [row] = (
    await tx.execute(
      sql`select team_id,team,revision,origin from edenforge.teams where user_id=${user} and team_id=${op.teamId}::uuid for update`,
    )
  ).rows as TeamRow[];
  if (!row) throw new TeamFailure(404, "team-unavailable");
  if (row.revision !== op.revision)
    throw new TeamFailure(409, "stale-revision");
  if (op.kind === "delete") {
    await tx.execute(
      sql`insert into edenforge.team_deletions(user_id,team_id,origin) values (${user},${row.team_id}::uuid,${row.origin})`,
    );
    await tx.execute(
      sql`delete from edenforge.teams where user_id=${user} and team_id=${row.team_id}::uuid`,
    );
    return { deleted: row.team_id };
  }
  const team = teamSchema.parse(row.team);
  if (op.kind === "duplicate")
    return { teams: [await insertTeam(tx, user, copy(team, op.name))] };
  let next: Team;
  try {
    next = teamSchema.parse(apply(team, op.edit));
  } catch {
    throw new TeamFailure(409, "invalid-formation-change");
  }
  const payload = teamPayload(next);
  const changed = hash(canonical(team)) !== hash(canonical(next));
  const revision = row.revision + Number(changed);
  if (changed)
    await tx.execute(
      sql`update edenforge.teams set team=${payload}::jsonb, revision=${revision},updated_at=clock_timestamp() where user_id=${user} and team_id=${row.team_id}::uuid`,
    );
  return { teams: [{ teamId: row.team_id, revision }] };
}

export async function mutateTeams(
  tx: CollectionTransaction,
  user: string,
  command: TeamCommand,
) {
  const generation = await control(tx);
  if (generation !== command.generation)
    throw new TeamFailure(409, "stale-generation");
  const { commandId } = command;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([user, commandId])},983044))`,
  );
  await admit(tx, commandId);
  const requestHash = hash(canonical(command));
  const [receipt] = (
    await tx.execute(
      sql`select request_hash,result from edenforge.team_receipts where user_id=${user} and command_id=${commandId}::uuid`,
    )
  ).rows;
  if (receipt && receipt.request_hash !== requestHash)
    throw new TeamFailure(409, "command-id-reused");
  const result = receipt
    ? (receipt.result as Acknowledgment)
    : await execute(tx, user, command.operation);
  // This short final lock is shared by pruning and receipt insertion, not by team edits.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${user},983045))`,
  );
  const expires = await admit(tx, commandId);
  const [counts] = (
    await tx.execute(
      sql`select (select receipts from edenforge.team_receipt_counts where user_id=${user}) as expected,(select count(*) from edenforge.team_receipts where user_id=${user}) as actual`,
    )
  ).rows;
  if (Number(counts.expected ?? 0) !== Number(counts.actual))
    throw new TeamFailure(503, "receipt-integrity");
  if (receipt) return { generation, commandId, ...result };
  const removed = (
    await tx.execute(
      sql`delete from edenforge.team_receipts where user_id=${user} and expires_at<=clock_timestamp() returning command_id`,
    )
  ).rows.length;
  const count = Number(counts.actual) - removed;
  const limit =
    teamReceiptLimit +
    (command.operation.kind === "delete" ? teamDeletionReserve : 0);
  if (count >= limit) throw new TeamFailure(429, "receipt-capacity");
  await tx.execute(
    sql`insert into edenforge.team_receipts(user_id,command_id,request_hash,expires_at,result) values (${user},${commandId}::uuid,${requestHash},${expires}::timestamptz,${JSON.stringify(result)}::jsonb)`,
  );
  await tx.execute(
    sql`insert into edenforge.team_receipt_counts(user_id,receipts) values (${user},${count + 1}) on conflict(user_id) do update set receipts=excluded.receipts`,
  );
  await admit(tx, commandId); // If the deadline passed during final statements, roll back all writes.
  return { generation, commandId, ...result };
}
