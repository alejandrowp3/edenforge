import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { accountLock, teamFenceLock } from "../db/account-lifecycle.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../db/collection.ts";
import { readCloudCollection } from "../db/cloud.ts";
import { strategyCapability } from "../db/capability.ts";
import type { Form } from "../../features/catalog/schema.ts";
import {
  disclosureSchema,
  requestMetadataSchema,
  snapshotSchema,
  type StrategySnapshot,
} from "../../features/strategy-requests/schema.ts";
import {
  projectStrategySnapshot,
  withRequestedTeam,
} from "../../features/strategy-requests/snapshot.ts";
import {
  snapshotHistorySchema,
  strategyRequestUrl,
  type StrategyCommand,
} from "../../features/strategy-requests/api.ts";
import { parseKeyring, type Keyring } from "../team-sharing/crypto.ts";
import {
  deriveRequestToken,
  requestReview,
  requestTokenDigest,
  verifyRequestReview,
} from "./crypto.ts";

/** The database's own caps, repeated here only to describe them to the client. */
export const openRequestLimit = 5;
export const retainedRequestLimit = 30;

export class StrategyFailure extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail: Record<string, unknown> | undefined;
  constructor(code: string, status: number, detail?: Record<string, unknown>) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}
export const fail = (
  code: string,
  status = 409,
  detail?: Record<string, unknown>,
): never => {
  throw new StrategyFailure(code, status, detail);
};
/**
 * The keyring, read only once the capability gate has passed and only by the
 * operations that derive or verify key material.
 *
 * An absent or invalid EDENFORGE_TEAM_SHARE_KEYRING is a deployment fault, not
 * a refusal of this request: it answers "strategy-requests-unavailable" and
 * never reveals why. It is never repaired here: no fallback key is made and no
 * missing version is regenerated.
 */
function keyring(ring: Keyring | undefined): Keyring {
  if (ring) return ring;
  try {
    return parseKeyring(process.env.EDENFORGE_TEAM_SHARE_KEYRING ?? "");
  } catch {
    return fail("strategy-requests-unavailable", 503);
  }
}

/**
 * The database raises bare domain codes. Anything it does not name is an
 * unexpected failure: it may have happened after the commit, so it must never
 * read as a refusal, and its message never reaches the client.
 */
const databaseMessage = (error: unknown): string => {
  if (!(error instanceof Error)) return "";
  return error.cause ? databaseMessage(error.cause) : error.message;
};
const commandFailures: Record<string, [string, number]> = {
  "invalid-input": ["invalid-input", 400],
  "request-exists": ["request-exists", 409],
  "request-unavailable": ["request-unavailable", 404],
  "revision-conflict": ["revision-conflict", 409],
  "snapshot-stale": ["snapshot-stale", 409],
  "link-conflict": ["link-conflict", 409],
  "limit-reached": ["limit-reached", 409],
  "quota-exceeded": ["quota-exceeded", 429],
  "receipt-capacity": ["receipt-capacity", 429],
  "command-conflict": ["command-conflict", 409],
  "command-expired": ["command-expired", 409],
  "expiry-required": ["expiry-required", 409],
  "expiry-shortened": ["expiry-shortened", 409],
  "expiry-outside-window": ["invalid-input", 400],
  "proposal-unavailable": ["proposal-unavailable", 404],
  "proposal-exists": ["proposal-exists", 409],
  "proposal-conflict": ["proposal-conflict", 409],
  "request-closed": ["request-closed", 409],
  "not-accepting": ["not-accepting", 409],
  "contributor-unavailable": ["contributor-unavailable", 404],
  "stale-generation": ["stale-generation", 409],
  "strategy-unavailable": ["strategy-requests-unavailable", 503],
  "guests-not-accepted": ["guests-not-accepted", 409],
  "guests-full": ["guests-full", 409],
  "guests-paused": ["guests-paused", 429],
};
/**
 * The stable code and status a refusal is shown as, or null when nothing names
 * it and it must be treated as unexpected.
 *
 * A closed recovery fence reaches the service as the trigger's own message,
 * from the session wrapper rather than from a command, and is answered exactly
 * as a disabled, unmigrated or unactivated installation is.
 */
export function strategyCode(error: unknown): [string, number] | null {
  if (error instanceof StrategyFailure) return [error.code, error.status];
  const message = databaseMessage(error);
  if (message === "EdenForge recovery fence is closed")
    return ["strategy-requests-unavailable", 503];
  return commandFailures[message] ?? null;
}
export function commandFailure(error: unknown): never {
  if (error instanceof StrategyFailure) throw error;
  const mapped = strategyCode(error);
  if (mapped) return fail(mapped[0], mapped[1]);
  throw error;
}

async function requireReadCommitted(tx: CollectionTransaction) {
  const row = (
    await tx.execute(
      sql`select current_setting('transaction_isolation') as isolation`,
    )
  ).rows[0];
  if (row?.isolation !== "read committed")
    return fail("unsupported-isolation", 503);
}

/**
 * The recovery generation every command must bind to.
 *
 * This is the whole capability gate: capability 3, an unactivated capability 4,
 * and a fenced or restore-blocked installation are all refused here, before any
 * request row is read, and all with the same code.
 */
export async function strategyState(
  tx: CollectionTransaction,
  account: string,
) {
  await requireReadCommitted(tx);
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`);
  const context = (
    await tx.execute(
      sql`select current_setting('edenforge.user_id', true) as account`,
    )
  ).rows[0];
  if (context?.account !== account) return fail("account-changed", 403);
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(${accountLock(account)})`,
  );
  const rows = (
    await tx.execute(
      sql`select generation, state, schema_capability, recovery_capability
        from edenforge.cloud_team_control_backing where singleton`,
    )
  ).rows;
  if (
    rows.length !== 1 ||
    rows[0].schema_capability !== strategyCapability ||
    rows[0].recovery_capability !== strategyCapability ||
    !["ready", "disabled"].includes(String(rows[0].state))
  )
    return fail("strategy-requests-unavailable", 503);
  // Only now, with capability 4 established, is a capability-4 column named.
  const activation = (
    await tx.execute(
      sql`select strategy_requests_activated_at is not null as activated
        from edenforge.cloud_team_control_backing where singleton`,
    )
  ).rows[0];
  if (activation?.activated !== true)
    return fail("strategy-requests-unavailable", 503);
  return z.uuid().parse(rows[0].generation);
}

/** Only the two catalog facts a snapshot needs; the rest of the row is irrelevant. */
async function catalogForms(tx: CollectionTransaction) {
  const rows = (
    await tx.execute(
      sql`select id, identity_id, metadata->'stellar' as stellar
        from edenforge.character_forms`,
    )
  ).rows;
  const catalog = new Map<string, Form>();
  for (const row of rows)
    catalog.set(String(row.id), {
      id: String(row.id),
      identityId: String(row.identity_id),
      ...(typeof row.stellar === "boolean" ? { stellar: row.stellar } : {}),
    } as Form);
  return catalog;
}

export const isoOf = (value: unknown) => new Date(String(value)).toISOString();

const requestColumns = sql`r.id, r.title, r.status, r.created_at, r.updated_at, r.expires_at,
  r.revision, r.snapshot_version, r.link_generation, r.key_version, r.link_namespace,
  case when r.status='closed' then 'closed'
    when r.expires_at<=statement_timestamp() then 'expired' else 'open' end as derived_status,
  -- Hidden proposals and those of a blocked contributor are already invisible
  -- to everyone but their author, so the counts never mention either.
  (select count(p.id) from edenforge.strategy_proposals p
    where p.request_id=r.id and p.state='active') as proposals,
  (select count(p.id) from edenforge.strategy_proposals p
    where p.request_id=r.id and p.state='active'
      and p.revision>p.requester_seen_revision) as unread`;

const summaryOf = (row: Record<string, unknown>) => ({
  id: z.uuid().parse(row.id),
  title: String(row.title),
  status: String(row.derived_status) as "open" | "closed" | "expired",
  createdAt: isoOf(row.created_at),
  updatedAt: isoOf(row.updated_at),
  expiresAt: isoOf(row.expires_at),
  revision: Number(row.revision),
  snapshotVersion: Number(row.snapshot_version),
  linkGeneration: Number(row.link_generation),
  unread: Number(row.unread),
  proposals: Number(row.proposals),
});

/**
 * The owner's own row. RLS already scopes it and the predicate documents the
 * intent; the row is not locked here, because every command re-reads and locks
 * it inside the database.
 */
export async function readOwnedRequest(
  tx: CollectionTransaction,
  account: string,
  requestId: string,
) {
  const rows = (
    await tx.execute(
      sql`select ${requestColumns}, r.description, r.constraints, r.videos,
        r.accept_guests, r.snapshot, r.snapshot_refreshed_at, r.snapshot_history
      from edenforge.strategy_requests r
      where r.id=${requestId}::uuid and r.owner_id=${account}`,
    )
  ).rows;
  return rows[0] ?? null;
}
const ownedRequest = async (
  tx: CollectionTransaction,
  account: string,
  requestId: string,
) =>
  (await readOwnedRequest(tx, account, requestId)) ??
  fail("request-unavailable", 404);

/**
 * The three facts a review read needs about the owner's own request. A request
 * that belongs to someone else, never existed or was deleted is one answer.
 */
export async function ownedRequestSummary(
  tx: CollectionTransaction,
  account: string,
  requestId: string,
) {
  const rows = (
    await tx.execute(
      sql`select r.id, r.revision, r.snapshot_version
        from edenforge.strategy_requests r
        where r.id=${requestId}::uuid and r.owner_id=${account}`,
    )
  ).rows;
  const row = rows[0];
  if (!row) return fail("request-unavailable", 404);
  return {
    id: z.uuid().parse(row.id),
    revision: Number(row.revision),
    snapshotVersion: Number(row.snapshot_version),
  };
}

export async function strategyOverview(
  tx: CollectionTransaction,
  account: string,
) {
  const generation = await strategyState(tx, account);
  const rows = (
    await tx.execute(
      sql`select ${requestColumns} from edenforge.strategy_requests r
        where r.owner_id=${account}
        order by r.created_at desc, r.id limit ${retainedRequestLimit}`,
    )
  ).rows;
  const requests = rows.map(summaryOf);
  return {
    generation,
    openLimit: openRequestLimit,
    retainedLimit: retainedRequestLimit,
    unread: requests.reduce((total, entry) => total + entry.unread, 0),
    requests,
  };
}

export async function strategyRequestDetail(
  tx: CollectionTransaction,
  account: string,
  requestId: string,
  ring?: Keyring,
) {
  await strategyState(tx, account);
  const row = await ownedRequest(tx, account, requestId);
  return {
    ...summaryOf(row),
    description: String(row.description),
    constraints: z.array(z.string()).parse(row.constraints),
    videos: z.array(z.unknown()).parse(row.videos),
    acceptGuests: row.accept_guests === true,
    snapshot: snapshotSchema.parse(row.snapshot),
    snapshotRefreshedAt: isoOf(row.snapshot_refreshed_at),
    snapshotHistory: snapshotHistorySchema.parse(
      (row.snapshot_history as { at: string }[]).map((entry) => ({
        ...entry,
        at: isoOf(entry.at),
      })),
    ),
    // A link whose key version has left the keyring still resolves for visitors
    // but can no longer be re-derived, so the owner is offered Replace instead.
    // Without a usable keyring no version can be re-derived, so the answer is
    // simply false; reading the request needs no key material.
    keyVersionAvailable: (() => {
      try {
        return keyring(ring).keys.has(Number(row.key_version));
      } catch {
        return false;
      }
    })(),
  };
}

/**
 * The owner's own copy of the current link.
 *
 * It is derived on demand and never stored, never part of a read model and
 * never placed in a path, query string or log.
 */
export async function strategyRequestLink(
  tx: CollectionTransaction,
  account: string,
  requestId: string,
  origin: string,
  ring?: Keyring,
) {
  await strategyState(tx, account);
  const row = await ownedRequest(tx, account, requestId);
  const keys = keyring(ring);
  try {
    return {
      requestId: z.uuid().parse(row.id),
      linkGeneration: Number(row.link_generation),
      url: strategyRequestUrl(
        origin,
        deriveRequestToken(
          keys,
          Number(row.key_version),
          account,
          String(row.id),
          Number(row.link_generation),
          String(row.link_namespace),
        ),
      ),
    };
  } catch {
    return fail("link-unavailable", 409);
  }
}

type PreviewInput = {
  kind: "create" | "refresh";
  requestId: string;
  source: "cloud" | "guest-published";
  disclosure: z.infer<typeof disclosureSchema>;
  expiresInDays?: number;
  expectedSnapshotVersion?: number;
  collection?: unknown;
  team?: StrategySnapshot["team"] | null;
  characters?: StrategySnapshot["characters"];
};

/**
 * Compute what the owner is about to publish, and authenticate it.
 *
 * The review MAC binds the owner, the request, the snapshot version, the
 * disclosure, the canonical snapshot and the expiry, so confirmation commits
 * exactly what was reviewed. Nothing is written here, and the owner's current
 * collection is never published by a later step reading it again.
 */
export async function previewStrategySnapshot(
  tx: CollectionTransaction,
  account: string,
  input: PreviewInput,
  ring?: Keyring,
) {
  const generation = await strategyState(tx, account);
  const disclosure = disclosureSchema.parse(input.disclosure);
  let collection: unknown;
  let sourceRevision: number | null = null;
  if (input.source === "cloud") {
    const cloud = await readCloudCollection(tx, account);
    collection = cloud.collection;
    sourceRevision = cloud.revision;
  } else {
    if (input.collection === undefined) return fail("invalid-input", 400);
    collection = input.collection;
  }
  let snapshot: StrategySnapshot;
  try {
    snapshot = projectStrategySnapshot(
      collection,
      disclosure,
      await catalogForms(tx),
    );
  } catch {
    return fail("invalid-input", 400);
  }

  let snapshotVersion = 1;
  let expiresAt: string;
  let published: StrategySnapshot | undefined;
  if (input.kind === "create") {
    const existing = (
      await tx.execute(
        sql`select 1 from edenforge.strategy_requests
          where id=${input.requestId}::uuid and owner_id=${account}`,
      )
    ).rows;
    if (existing.length) return fail("request-exists", 409);
    // Chosen once, here, and then carried inside the signed review, so the
    // command that confirms it fingerprints the same value however late it
    // arrives or however often it is retried.
    const days = z.literal([7, 30, 90]).parse(input.expiresInDays);
    expiresAt = isoOf(
      (
        await tx.execute(
          sql`select statement_timestamp() + make_interval(days => ${days}) as at`,
        )
      ).rows[0].at,
    );
  } else {
    const row = await ownedRequest(tx, account, input.requestId);
    if (Number(row.snapshot_version) !== input.expectedSnapshotVersion)
      return fail("snapshot-stale", 409, {
        currentVersion: Number(row.snapshot_version),
      });
    snapshotVersion = Number(row.snapshot_version) + 1;
    expiresAt = isoOf(row.expires_at);
    published = snapshotSchema.parse(row.snapshot);
  }
  try {
    snapshot = withRequestedTeam(snapshot, input, published);
  } catch {
    return fail("invalid-input", 400);
  }
  return {
    generation,
    requestId: input.requestId,
    snapshot,
    snapshotVersion,
    disclosure,
    expiresAt,
    review: requestReview(
      keyring(ring),
      generation,
      account,
      input.requestId,
      snapshotVersion,
      disclosure,
      snapshot,
      expiresAt,
    ),
    sourceRevision,
  };
}

/**
 * Whether this owner already holds a live receipt for this command identity.
 *
 * It is read only after the recovery generation has been checked, and only to
 * decide whether a command still has to be authorized from scratch. A replay is
 * settled by the database, which compares the client's own input against the
 * receipt and returns the original result, so a retry does not depend on the
 * keyring still holding the key version its review was signed with. It never
 * widens what a first execution may do: without a receipt, every command is
 * authorized in full.
 */
export async function hasReceipt(
  tx: CollectionTransaction,
  account: string,
  commandId: string,
) {
  return (
    (
      await tx.execute(
        sql`select command_id from edenforge.strategy_commands
          where owner_id=${account} and command_id=${commandId}::uuid
            and expires_at>statement_timestamp()`,
      )
    ).rows.length === 1
  );
}

/** The reviewed snapshot, re-validated and proven to be the one that was shown. */
function reviewedSnapshot(
  ring: Keyring,
  generation: string,
  account: string,
  operation: {
    requestId: string;
    disclosure: z.infer<typeof disclosureSchema>;
    snapshot: unknown;
    expiresAt: string;
    review: string;
  },
  snapshotVersion: number,
) {
  const parsed = snapshotSchema.safeParse(operation.snapshot);
  if (!parsed.success) return fail("invalid-input", 400);
  const snapshot = parsed.data;
  const disclosure = disclosureSchema.parse(operation.disclosure);
  if (
    snapshot.disclosure.stellar !== disclosure.stellar ||
    snapshot.disclosure.rarity !== disclosure.rarity ||
    snapshot.disclosure.points !== disclosure.points
  )
    return fail("invalid-input", 400);
  if (
    !verifyRequestReview(
      ring,
      operation.review,
      generation,
      account,
      operation.requestId,
      snapshotVersion,
      disclosure,
      snapshot,
      operation.expiresAt,
    )
  )
    return fail("stale-review", 409);
  return snapshot;
}

/**
 * Run one requester command.
 *
 * Every rule that protects the data — receipts and their original results,
 * quotas, write budgets, revisions, limits, expiry and recovery fencing — lives
 * in `strategy_request_command`. This function only decides what the command
 * says and never re-implements any of it.
 */
export async function runStrategyCommand(
  tx: CollectionTransaction,
  account: string,
  command: StrategyCommand,
  ring?: Keyring,
) {
  const generation = await strategyState(tx, account);
  if (command.generation !== generation) return fail("stale-generation", 409);
  // Only create, refresh and replace touch key material; the other commands
  // run without a keyring.
  const keys = () => keyring(ring);
  const replay = await hasReceipt(tx, account, command.commandId);
  const operation = command.operation;
  const requestId = operation.requestId;
  let input: Record<string, unknown> = {};
  let expectedRevision: number | null = null;

  switch (operation.kind) {
    case "create": {
      const metadata = requestMetadataSchema.parse(operation.metadata);
      const current = keys();
      const snapshot = replay
        ? operation.snapshot
        : reviewedSnapshot(current, generation, account, operation, 1);
      const token = deriveRequestToken(
        current,
        current.current,
        account,
        requestId,
        1,
        operation.linkNamespace,
      );
      input = {
        ...metadata,
        constraints: metadata.constraints ?? [],
        videos: metadata.videos ?? [],
        expiresAt: operation.expiresAt,
        keyVersion: current.current,
        linkNamespace: operation.linkNamespace,
        tokenDigest: requestTokenDigest(token),
        snapshot,
      };
      break;
    }
    case "refresh": {
      expectedRevision = operation.expectedRevision;
      const snapshot = replay
        ? operation.snapshot
        : reviewedSnapshot(
            keys(),
            generation,
            account,
            operation,
            operation.expectedSnapshotVersion + 1,
          );
      input = {
        expectedSnapshotVersion: operation.expectedSnapshotVersion,
        snapshot,
      };
      break;
    }
    case "edit": {
      expectedRevision = operation.expectedRevision;
      const metadata = requestMetadataSchema.parse(operation.metadata);
      input = {
        ...metadata,
        constraints: metadata.constraints ?? [],
        videos: metadata.videos ?? [],
      };
      break;
    }
    case "close":
    case "delete":
      expectedRevision = operation.expectedRevision;
      break;
    case "reopen":
      expectedRevision = operation.expectedRevision;
      if (operation.expiresInDays !== undefined)
        input = { expiresInDays: operation.expiresInDays };
      break;
    case "extend":
      expectedRevision = operation.expectedRevision;
      input = { expiresInDays: operation.expiresInDays };
      break;
    case "replace": {
      expectedRevision = operation.expectedRevision;
      // A replay must not depend on the row still being there: a request this
      // command already deleted, or whose link was replaced again since, still
      // replays its own original result. Link material the command never
      // reaches is simply absent, and the database refuses it if it is needed.
      // The new token is derived from the generation this command expects, not
      // from the one the row happens to show now, so the digest that is stored
      // always belongs to the generation the command produces: the database
      // refuses the command outright when the two no longer agree. The
      // namespace is fixed for the life of the request, so reading it is safe.
      const row = await readOwnedRequest(tx, account, requestId);
      const current = row ? keys() : null;
      input = {
        expectedLinkGeneration: operation.expectedLinkGeneration,
        ...(row && current
          ? {
              keyVersion: current.current,
              tokenDigest: requestTokenDigest(
                deriveRequestToken(
                  current,
                  current.current,
                  account,
                  requestId,
                  operation.expectedLinkGeneration + 1,
                  String(row.link_namespace),
                ),
              ),
            }
          : {}),
      };
      break;
    }
  }

  let result: Record<string, unknown>;
  try {
    result = (
      await tx.execute(
        sql`select edenforge.strategy_request_command(${generation}::uuid,
            ${command.commandId}::uuid, ${operation.kind}, ${requestId}::uuid,
            ${expectedRevision}::integer, ${JSON.stringify(input)}::jsonb) as result`,
      )
    ).rows[0].result as Record<string, unknown>;
  } catch (error) {
    return commandFailure(error);
  }
  return {
    generation,
    commandId: command.commandId,
    requestId: z.uuid().parse(result.requestId),
    revision: Number(result.revision),
    snapshotVersion: Number(result.snapshotVersion),
    linkGeneration: Number(result.linkGeneration),
    deleted: result.deleted === true,
  };
}

/**
 * Anonymous resolution of a request link.
 *
 * Every unavailable cause — unknown token, replaced link, deleted request,
 * deleted owner, a fenced installation, the feature not activated — returns
 * exactly nothing, so none of them can be told apart.
 */
export async function resolveStrategyRequest(
  tx: CollectionTransaction,
  token: string,
) {
  let digest: string;
  try {
    digest = requestTokenDigest(token);
  } catch {
    return null;
  }

  await tx.execute(sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`);
  const ready = (
    await tx.execute(
      sql`select to_regprocedure('edenforge.resolve_strategy_request(text)') is not null
        as present`,
    )
  ).rows[0];
  if (ready?.present !== true)
    return fail("strategy-requests-unavailable", 503);
  const enabled = (
    await tx.execute(sql`select edenforge.strategy_enabled() as enabled`)
  ).rows[0];
  if (enabled?.enabled !== true)
    return fail("strategy-requests-unavailable", 503);
  const row = (
    await tx.execute(
      sql`select edenforge.resolve_strategy_request(${digest}) as request`,
    )
  ).rows[0];
  return (row?.request as Record<string, unknown> | null) ?? null;
}

/** Whether requests made through this link take teams from people without an account. */
export async function strategyAcceptsGuests(
  tx: CollectionTransaction,
  token: string,
) {
  const row = (
    await tx.execute(
      sql`select edenforge.strategy_accepts_guests(${requestTokenDigest(token)}) as accepts`,
    )
  ).rows[0];
  return row?.accepts === true;
}

/** A write only ever comes from this site's own pages. */
export async function requireSameOrigin(request: Request) {
  const { authConfig } = await import("../auth.ts");
  if (
    !authConfig ||
    new URL(request.url).origin !== authConfig.origin ||
    request.headers.get("origin") !== authConfig.origin
  )
    return fail("forbidden", 403);
}

/** The session wrapper every protected requester call shares with Team Sharing. */
export async function withStrategyRequest<T>(
  request: Request,
  expectedAccount: string,
  work: (tx: CollectionTransaction, account: string) => Promise<T>,
) {
  await requireSameOrigin(request);
  const { verifiedAccount } = await import("../auth.ts");
  const account = await verifiedAccount();
  if (!account) return fail("session-expired", 401);
  if (account.id !== expectedAccount) return fail("account-changed", 403);
  return withCollectionSession(
    async () => ({ user: account }),
    async (tx, id) => {
      await requireReadCommitted(tx);
      return work(tx, id);
    },
  );
}
