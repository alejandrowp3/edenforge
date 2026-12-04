import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import {
  applyOperation,
  changedEntries,
  snapshotSchema,
  type mutationSchema,
} from "../../features/collection/cloud-model.ts";
import {
  exportCollection,
  maxCollectionBytes,
  progressSchema,
  type Collection,
} from "../../features/collection/model.ts";
import { writeProgress, type CollectionTransaction } from "./collection.ts";
import {
  collectionForms,
  collectionRevisions,
  identityProgress,
} from "./schema.ts";

export class CollectionLimitError extends Error {}

export async function readCloudCollection(
  tx: CollectionTransaction,
  account: string,
) {
  // A single statement gives the revision and both projections from the same database snapshot.
  const [row] = (
    await tx.execute(sql`
    select coalesce((select revision from ${collectionRevisions} where user_id = ${account}), 0) as revision,
      jsonb_build_object(
        'forms', coalesce((select jsonb_object_agg(form_id, jsonb_strip_nulls(jsonb_build_object('owned', owned, 'rarity', rarity, 'stellar', stellar))) from ${collectionForms} where user_id = ${account}), '{}'::jsonb),
        'points', coalesce((select jsonb_object_agg(identity_id, points) from ${identityProgress} where user_id = ${account}), '{}'::jsonb)
      ) as collection
  `)
  ).rows;
  return snapshotSchema.parse(row);
}

export async function mutateCloudCollection(
  tx: CollectionTransaction,
  account: string,
  request: z.infer<typeof mutationSchema>,
) {
  await tx
    .insert(collectionRevisions)
    .values({ userId: account })
    .onConflictDoNothing();
  const [locked] = await tx
    .select()
    .from(collectionRevisions)
    .where(eq(collectionRevisions.userId, account))
    .for("update");
  const digest = createHash("sha256")
    .update(JSON.stringify([request.revision, request.operation]))
    .digest("hex");
  const current = await readCloudCollection(tx, account);
  if (
    locked.lastMutation === request.mutationId &&
    locked.lastDigest === digest
  ) {
    return { conflict: false, snapshot: current };
  }
  if (
    locked.revision !== request.revision ||
    locked.lastMutation === request.mutationId
  ) {
    return { conflict: true, snapshot: current };
  }

  const next = applyOperation(current.collection, request.operation);
  if (
    !progressSchema.safeParse(next).success ||
    Buffer.byteLength(exportCollection(next)) > maxCollectionBytes
  ) {
    throw new CollectionLimitError("This collection exceeds its size limit.");
  }

  const delta = changedEntries(current.collection, next);
  const save: Collection = { forms: {}, points: {} };
  const removedForms: string[] = [];
  const removedPoints: string[] = [];
  for (const [id, entry] of Object.entries(delta.forms)) {
    if (entry.after === undefined) removedForms.push(id);
    else save.forms[id] = entry.after;
  }
  for (const [id, entry] of Object.entries(delta.points)) {
    if (entry.after === undefined) removedPoints.push(id);
    else save.points[id] = entry.after;
  }
  if (removedForms.length)
    await tx
      .delete(collectionForms)
      .where(
        and(
          eq(collectionForms.userId, account),
          inArray(collectionForms.formId, removedForms),
        ),
      );
  if (removedPoints.length)
    await tx
      .delete(identityProgress)
      .where(
        and(
          eq(identityProgress.userId, account),
          inArray(identityProgress.identityId, removedPoints),
        ),
      );
  await writeProgress(tx, account, save, true);
  const revision = locked.revision + 1;
  await tx
    .update(collectionRevisions)
    .set({ revision, lastMutation: request.mutationId, lastDigest: digest })
    .where(eq(collectionRevisions.userId, account));
  return { conflict: false, snapshot: { revision, collection: next } };
}
