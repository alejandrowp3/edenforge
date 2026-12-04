import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import {
  hostedPrefix,
  type ShareAction,
} from "../../features/collection/hosted-share.ts";
import {
  collectionSchema,
  maxCollectionBytes,
} from "../../features/collection/model.ts";
import { snapshotOf } from "../../features/collection/share.ts";
import { readCloudCollection } from "./cloud.ts";
import type { CollectionTransaction } from "./collection.ts";
import { openDatabase } from "./connection.ts";
import {
  characterForms,
  collectionRevisions,
  collectionShares,
} from "./schema.ts";

const activeLimit = 12;
const retainedLimit = 64;
const digestOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const { id, userId, createdAt, expiresAt, revokedAt } = collectionShares;
const active = and(
  isNull(revokedAt),
  or(isNull(expiresAt), gt(expiresAt, sql`statement_timestamp()`)),
);

export async function listShares(tx: CollectionTransaction, account: string) {
  return tx
    .select({
      id,
      createdAt,
      expiresAt,
      revokedAt,
      status: sql<string>`case when ${revokedAt} is not null then 'Revoked' when ${expiresAt} <= statement_timestamp() then 'Expired' else 'Active' end`,
    })
    .from(collectionShares)
    .where(eq(userId, account))
    .orderBy(desc(createdAt), id)
    .limit(retainedLimit);
}

export async function manageShare(
  tx: CollectionTransaction,
  account: string,
  action: ShareAction,
  origin: string,
) {
  if (action.action === "revoke") {
    const updated = await tx
      .update(collectionShares)
      .set({ revokedAt: sql`statement_timestamp()` })
      .where(and(eq(userId, account), eq(id, action.id), active))
      .returning({ id });
    return updated.length
      ? { status: 200, body: { revoked: true } }
      : { status: 404, body: { error: "Active share link unavailable." } };
  }

  // Serializes creation with both collection writes and other link creations.
  await tx
    .insert(collectionRevisions)
    .values({ userId: account })
    .onConflictDoNothing();
  const [locked] = await tx
    .select({ revision: collectionRevisions.revision })
    .from(collectionRevisions)
    .where(eq(collectionRevisions.userId, account))
    .for("update");
  if (locked.revision !== action.revision)
    return {
      status: 409,
      body: {
        error: "Your cloud collection changed. Refresh and preview it again.",
      },
    };
  const { collection } = await readCloudCollection(tx, account);
  const identities = action.privacy.points
    ? new Map(
        (
          await tx
            .select({
              id: characterForms.id,
              identityId: characterForms.identityId,
            })
            .from(characterForms)
        ).map((form) => [form.id, form.identityId]),
      )
    : new Map<string, string>();
  const snapshot = collectionSchema.parse({
    version: 1,
    collection: snapshotOf(
      collection,
      action.privacy.stellar,
      (form) => identities.get(form),
      action.privacy,
    ),
  });
  if (Buffer.byteLength(JSON.stringify(snapshot)) > maxCollectionBytes)
    return {
      status: 413,
      body: { error: "This collection is too large to share." },
    };
  if (action.action === "preview") return { status: 200, body: snapshot };

  const links = await listShares(tx, account);
  if (links.filter((link) => link.status === "Active").length >= activeLimit)
    return {
      status: 409,
      body: {
        error:
          "You have 12 active links. Revoke a link before creating another.",
      },
    };
  if (links.length >= retainedLimit) {
    const oldestInactive = links.findLast((link) => link.status !== "Active");
    if (oldestInactive)
      await tx
        .delete(collectionShares)
        .where(and(eq(userId, account), eq(id, oldestInactive.id)));
  }
  const token = randomBytes(24).toString("base64url");
  const expiry =
    action.expiration === "never"
      ? null
      : sql`now() + ${Number(action.expiration)}::integer * interval '1 day'`;
  // Name only the columns the runtime is permitted to insert.
  await tx.execute(sql`
    insert into ${collectionShares} (user_id, token_digest, snapshot, privacy, revision, expires_at)
    values (${account}, ${digestOf(token)}, ${JSON.stringify(snapshot)}::jsonb,
            ${JSON.stringify(action.privacy)}::jsonb, ${action.revision}, ${expiry})
  `);
  return {
    status: 201,
    body: { url: new URL(`/s${hostedPrefix}${token}`, origin).href },
  };
}

export async function resolveShare(token: string) {
  const connection = openDatabase("EDENFORGE_DATABASE_URL");
  try {
    const [row] = (
      await connection.db.execute(
        sql`select edenforge.resolve_collection_share(${digestOf(token)}) as snapshot`,
      )
    ).rows;
    return collectionSchema.safeParse(row?.snapshot);
  } finally {
    await connection.close();
  }
}
