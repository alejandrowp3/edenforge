import "server-only";
import { bridgeRuntime, isBridgeCapability } from "../db/capability.ts";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { accountLock, teamFenceLock } from "../db/account-lifecycle.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../db/collection.ts";
import { teamSchema } from "../../features/team-builder/model.ts";
import {
  publicTeamSchema,
  projectPublicTeam,
  maxPublicTeamBytes,
} from "../../features/team-sharing/projection.ts";
import {
  shareCommandDeadline,
  shareCommandExpiration,
  teamShareCommandSchema,
  type TeamShareCommand,
} from "../../features/team-sharing/commands.ts";
import {
  cloudReview,
  deriveTeamShareToken,
  parseKeyring,
  requestHash,
  teamShareTokenDigest,
  verifyCloudReview,
  type Keyring,
} from "./crypto.ts";

const activeLimit = 12,
  retainedLimit = 64,
  generalReceipts = 256,
  revocationReserve = 64;
export class TeamShareFailure extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
const fail = (code: string, status = 409): never => {
  throw new TeamShareFailure(code, status);
};
const ringFromEnvironment = () =>
  parseKeyring(process.env.EDENFORGE_TEAM_SHARE_KEYRING ?? "");

async function requireReadCommitted(tx: CollectionTransaction) {
  const row = (
    await tx.execute(
      sql`select current_setting('transaction_isolation') as isolation`,
    )
  ).rows[0];
  if (row?.isolation !== "read committed")
    return fail("unsupported-isolation", 503);
}
async function state(tx: CollectionTransaction, account: string) {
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
      sql`select c.generation,c.state,b.schema_capability from edenforge.cloud_team_control c join edenforge.cloud_team_control_backing b using(singleton) where c.singleton`,
    )
  ).rows;
  if (
    rows.length !== 1 ||
    !isBridgeCapability(rows[0].schema_capability) ||
    !["ready", "disabled"].includes(String(rows[0].state))
  )
    return fail("team-share-unavailable", 503);
  return String(rows[0].generation);
}
async function now(tx: CollectionTransaction) {
  const row = (
    await tx.execute(
      sql`select floor(extract(epoch from clock_timestamp())*1000) as now`,
    )
  ).rows[0];
  return Number(row.now);
}
async function admit(tx: CollectionTransaction, id: string) {
  try {
    return shareCommandDeadline(id, await now(tx));
  } catch {
    return fail("command-outside-window");
  }
}
async function teamProjection(
  tx: CollectionTransaction,
  user: string,
  teamId: string,
  revision: number,
) {
  const rows = (
    await tx.execute(
      sql`select team,revision from edenforge.teams where user_id=${user} and team_id=${teamId}::uuid for share`,
    )
  ).rows;
  if (rows.length !== 1 || Number(rows[0].revision) !== revision)
    return fail("stale-team");
  return projectPublicTeam(teamSchema.parse(rows[0].team));
}
function hasInvalidUnicode(value: unknown): boolean {
  if (typeof value === "string") {
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = value.charCodeAt(++i);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      } else if (c >= 0xdc00 && c <= 0xdfff) return true;
    }
    return false;
  }
  if (Array.isArray(value)) return value.some(hasInvalidUnicode);
  return (
    value !== null &&
    typeof value === "object" &&
    Object.values(value).some(hasInvalidUnicode)
  );
}
async function sizeCheck(tx: CollectionTransaction, projection: unknown) {
  if (hasInvalidUnicode(projection))
    return fail("projection-invalid-encoding", 400);
  const json = JSON.stringify(publicTeamSchema.parse(projection));
  const row = (
    await tx.execute(sql`select octet_length(${json}::jsonb::text) as bytes`)
  ).rows[0];
  if (Number(row.bytes) > maxPublicTeamBytes)
    return fail("projection-size", 413);
  return json;
}
export async function withTeamShareRequest<T>(
  request: Request,
  expectedAccount: string,
  work: (tx: CollectionTransaction, account: string) => Promise<T>,
) {
  const { authConfig, verifiedAccount } = await import("../auth.ts");
  if (
    !authConfig ||
    new URL(request.url).origin !== authConfig.origin ||
    request.headers.get("origin") !== authConfig.origin
  )
    return fail("forbidden", 403);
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
export async function previewCloudTeam(
  tx: CollectionTransaction,
  account: string,
  input: { teamId: string; revision: number; expiration: "7" | "30" | "never" },
  ring: Keyring = ringFromEnvironment(),
) {
  const generation = await state(tx, account);
  const projection = await teamProjection(
    tx,
    account,
    z.uuid().parse(input.teamId),
    z.number().int().min(1).parse(input.revision),
  );
  await sizeCheck(tx, projection);
  return {
    generation,
    projection,
    review: cloudReview(
      ring,
      account,
      generation,
      input.teamId,
      input.revision,
      projection,
      input.expiration,
    ),
  };
}
export async function listTeamShares(
  tx: CollectionTransaction,
  account: string,
) {
  await state(tx, account);
  return (
    await tx.execute(sql`select id,created_at,expires_at,revoked_at,
    case when revoked_at is not null then 'revoked' when expires_at<=statement_timestamp() then 'expired' else 'active' end as status
    from edenforge.team_shares where user_id=${account} order by created_at desc,id limit ${retainedLimit}`)
  ).rows;
}
/** Management view: the recovery generation commands must bind to, plus the account's links by publication-time name. */
export async function teamShareOverview(
  tx: CollectionTransaction,
  account: string,
) {
  const generation = await state(tx, account);
  const links = (
    await tx.execute(sql`select id,projection->>'name' as name,created_at,expires_at,revoked_at,
    case when revoked_at is not null then 'revoked' when expires_at<=statement_timestamp() then 'expired' else 'active' end as status
    from edenforge.team_shares where user_id=${account} order by created_at desc,id limit ${retainedLimit}`)
  ).rows;
  return {
    generation,
    activeLimit,
    links: links.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      createdAt: new Date(String(row.created_at)).toISOString(),
      expiresAt: row.expires_at
        ? new Date(String(row.expires_at)).toISOString()
        : null,
      revokedAt: row.revoked_at
        ? new Date(String(row.revoked_at)).toISOString()
        : null,
      status: String(row.status) as "active" | "expired" | "revoked",
    })),
  };
}
export async function mutateTeamShare(
  tx: CollectionTransaction,
  account: string,
  input: unknown,
  ring?: Keyring,
) {
  const keys = () => ring ?? ringFromEnvironment();
  const command: TeamShareCommand = teamShareCommandSchema.parse(input);
  const generation = await state(tx, account);
  if (generation !== command.generation) return fail("stale-generation");
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([account, command.commandId])},983046))`,
  );
  await admit(tx, command.commandId);
  const hash = requestHash(command);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${account},983047))`,
  );
  const expires = await admit(tx, command.commandId);
  const counts = (
    await tx.execute(
      sql`select receipts from edenforge.team_share_receipt_counts where user_id=${account}`,
    )
  ).rows;
  const inventory = (
    await tx.execute(
      sql`select command_id,generation,request_hash,expires_at,operation,share_id,key_version from edenforge.team_share_receipts where user_id=${account}`,
    )
  ).rows;
  if (
    counts.length > 1 ||
    Number(counts[0]?.receipts ?? 0) !== inventory.length ||
    inventory.length > generalReceipts + revocationReserve
  )
    return fail("receipt-integrity", 503);
  for (const row of inventory) {
    let deadline: number;
    try {
      deadline = shareCommandExpiration(String(row.command_id));
    } catch {
      return fail("receipt-integrity", 503);
    }
    const validOperation =
      row.operation === "create"
        ? Number.isInteger(row.key_version) && Number(row.key_version) > 0
        : row.operation === "revoke" && row.key_version === null;
    if (
      String(row.generation) !== generation ||
      new Date(String(row.expires_at)).getTime() !== deadline ||
      !validOperation ||
      !z.uuid().safeParse(row.share_id).success ||
      !/^[a-f0-9]{64}$/.test(String(row.request_hash))
    )
      return fail("receipt-integrity", 503);
  }
  const receipt = inventory.find(
    (row) => String(row.command_id) === command.commandId,
  );
  if (receipt && receipt.request_hash !== hash)
    return fail("command-id-reused");
  if (
    receipt &&
    ((command.operation.kind === "revoke" &&
      (receipt.operation !== "revoke" ||
        receipt.share_id !== command.operation.shareId)) ||
      (command.operation.kind !== "revoke" && receipt.operation !== "create"))
  )
    return fail("receipt-integrity", 503);
  if (receipt) {
    if (receipt.operation === "revoke")
      return { generation, commandId: command.commandId, revoked: true };
    const share = (
      await tx.execute(
        sql`select id,token_digest from edenforge.team_shares where user_id=${account} and id=${receipt.share_id}::uuid and revoked_at is null and (expires_at is null or expires_at>statement_timestamp())`,
      )
    ).rows[0];
    if (!share) return fail("share-unavailable", 404);
    const token = deriveTeamShareToken(
      keys(),
      Number(receipt.key_version),
      account,
      generation,
      command.commandId,
    );
    if (teamShareTokenDigest(token) !== share.token_digest)
      return fail("team-share-key-mismatch", 503);
    return {
      generation,
      commandId: command.commandId,
      shareId: String(receipt.share_id),
      token,
    };
  }
  const removed = (
    await tx.execute(
      sql`delete from edenforge.team_share_receipts where user_id=${account} and expires_at<=clock_timestamp() returning command_id`,
    )
  ).rows.length;
  const count = inventory.length - removed;
  const isRevoke = command.operation.kind === "revoke";
  if (count >= generalReceipts + (isRevoke ? revocationReserve : 0))
    return fail("receipt-capacity", 429);
  let shareId: string,
    token: string | undefined,
    keyVersion: number | null = null;
  if (command.operation.kind === "revoke") {
    const found = (
      await tx.execute(
        sql`select token_digest from edenforge.team_shares where user_id=${account} and id=${command.operation.shareId}::uuid`,
      )
    ).rows[0];
    if (!found) return fail("share-unavailable", 404);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${String(found.token_digest)},983048))`,
    );
    const updated = (
      await tx.execute(
        sql`update edenforge.team_shares set revoked_at=clock_timestamp() where user_id=${account} and id=${command.operation.shareId}::uuid and revoked_at is null and (expires_at is null or expires_at>statement_timestamp()) returning id`,
      )
    ).rows[0];
    if (!updated) return fail("share-unavailable", 404);
    shareId = String(updated.id);
  } else {
    const op = command.operation;
    const projection =
      op.kind === "create-guest"
        ? op.projection
        : await teamProjection(tx, account, op.teamId, op.revision);
    if (
      op.kind === "create-cloud" &&
      !verifyCloudReview(
        keys(),
        op.review,
        account,
        generation,
        op.teamId,
        op.revision,
        projection,
        op.expiration,
      )
    )
      return fail("stale-review");
    const payload = await sizeCheck(tx, projection);
    const totals = (
      await tx.execute(
        sql`select count(*) as total,count(*) filter(where revoked_at is null and (expires_at is null or expires_at>statement_timestamp())) as active from edenforge.team_shares where user_id=${account}`,
      )
    ).rows[0];
    if (Number(totals.active) >= activeLimit)
      return fail("active-capacity", 429);
    if (Number(totals.total) >= retainedLimit) {
      const removedShare = (
        await tx.execute(
          sql`delete from edenforge.team_shares where user_id=${account} and id=(select id from edenforge.team_shares where user_id=${account} and (revoked_at is not null or expires_at<=statement_timestamp()) order by created_at,id limit 1) returning id`,
        )
      ).rows;
      if (!removedShare.length) return fail("retained-capacity", 429);
    }
    const keyring = keys();
    keyVersion = keyring.current;
    token = deriveTeamShareToken(
      keyring,
      keyVersion,
      account,
      generation,
      command.commandId,
    );
    const tokenDigest = teamShareTokenDigest(token);
    const days = op.expiration === "never" ? null : Number(op.expiration);
    const inserted = (
      await tx.execute(
        sql`insert into edenforge.team_shares(user_id,token_digest,projection,expires_at) values (${account},${tokenDigest},${payload}::jsonb,case when ${days}::integer is null then null else clock_timestamp()+${days}::integer*interval '1 day' end) returning id`,
      )
    ).rows[0];
    shareId = String(inserted.id);
  }
  await tx.execute(
    sql`insert into edenforge.team_share_receipts(user_id,command_id,generation,request_hash,expires_at,operation,share_id,key_version) values (${account},${command.commandId}::uuid,${generation}::uuid,${hash},${expires}::timestamptz,${isRevoke ? "revoke" : "create"},${shareId}::uuid,${keyVersion})`,
  );
  await tx.execute(
    sql`insert into edenforge.team_share_receipt_counts(user_id,receipts) values (${account},${count + 1}) on conflict(user_id) do update set receipts=excluded.receipts`,
  );
  await admit(tx, command.commandId);
  return {
    generation,
    commandId: command.commandId,
    shareId,
    ...(token ? { token } : { revoked: true }),
  };
}
export async function resolveTeamShare(
  tx: CollectionTransaction,
  token: string,
) {
  let digest: string;
  try {
    digest = teamShareTokenDigest(token);
  } catch {
    return null;
  }
  // Two distinct statements after locking are required: a lock inside the same
  // SQL statement cannot refresh that statement's snapshot after revocation.
  await requireReadCommitted(tx);
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`);
  await tx.execute(bridgeRuntime);
  const owner = (
    await tx.execute(sql`select edenforge.team_share_owner(${digest}) as owner`)
  ).rows[0]?.owner;
  if (typeof owner !== "string") return null;
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(${accountLock(owner)})`,
  );
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtextextended(${digest},983048))`,
  );
  const row = (
    await tx.execute(
      sql`select edenforge.resolve_team_share(${digest}) as snapshot`,
    )
  ).rows[0]?.snapshot;
  const parsed = z
    .strictObject({
      projection: publicTeamSchema,
      expiresAt: z.string().nullable(),
    })
    .safeParse(row);
  return parsed.success ? parsed.data : null;
}
