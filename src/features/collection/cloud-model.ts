import { z } from "zod";
import { rarity, stableId } from "../catalog/schema.ts";
import {
  maxCollectionBytes,
  points,
  pointsFor,
  progressFor,
  progressSchema,
  sameForm,
  type Change,
  type Collection,
  type FormProgress,
} from "./model.ts";

export const accountHeader = "X-EdenForge-Account";
export const cloudCollectionKey = (account: string | null) =>
  ["private-collection", account] as const;
export const maxMutationBytes = maxCollectionBytes + 8192;
export const snapshotSchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  collection: progressSchema,
});
export type CloudSnapshot = z.infer<typeof snapshotSchema>;

const patchSchema = z.strictObject({
  forms: z
    .record(
      stableId,
      z
        .strictObject({
          owned: z.boolean().optional(),
          rarity: rarity.nullable().optional(),
          stellar: z.boolean().nullable().optional(),
        })
        .nullable(),
    )
    .refine((entries) => Object.keys(entries).length <= 2500),
  points: z
    .record(stableId, points.nullable())
    .refine((entries) => Object.keys(entries).length <= 2500),
});
export const cloudOperation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("patch"), patch: patchSchema }),
  z.strictObject({ kind: z.literal("replace"), collection: progressSchema }),
  z.strictObject({ kind: z.literal("keep") }),
]);
export const mutationSchema = z.strictObject({
  revision: z.number().int().min(0).max(2147483646),
  mutationId: z.uuid(),
  operation: cloudOperation,
});
export type CloudOperation = z.infer<typeof cloudOperation>;

export function applyOperation(
  collection: Collection,
  operation: CloudOperation,
): Collection {
  if (operation.kind === "keep") return collection;
  if (operation.kind === "replace") return operation.collection;
  const forms = { ...collection.forms };
  const values = { ...collection.points };
  for (const [id, patch] of Object.entries(operation.patch.forms)) {
    if (patch === null) {
      delete forms[id];
      continue;
    }
    const old = progressFor(collection, id);
    const form: FormProgress = { owned: patch.owned ?? old?.owned ?? false };
    const rarity = patch.rarity === undefined ? old?.rarity : patch.rarity;
    const stellar = patch.stellar === undefined ? old?.stellar : patch.stellar;
    if (rarity != null) form.rarity = rarity;
    if (stellar != null) form.stellar = stellar;
    forms[id] = form;
  }
  for (const [id, value] of Object.entries(operation.patch.points)) {
    if (value === null) delete values[id];
    else values[id] = value;
  }
  return { forms, points: values };
}

/** Exact replacement of touched entries only, including absent entries and cleared fields. */
export function exactPatch(
  change: Change,
  direction: "before" | "after",
): CloudOperation {
  return {
    kind: "patch",
    patch: {
      forms: Object.fromEntries(
        Object.entries(change.forms).map(([id, values]) => {
          const form = values[direction];
          return [
            id,
            form
              ? {
                  owned: form.owned,
                  rarity: form.rarity ?? null,
                  stellar: form.stellar ?? null,
                }
              : null,
          ];
        }),
      ),
      points: Object.fromEntries(
        Object.entries(change.points).map(([id, values]) => [
          id,
          values[direction] ?? null,
        ]),
      ),
    },
  };
}

export function mergeCollections(
  cloud: Collection,
  local: Collection,
  prefer: "cloud" | "local",
) {
  const forms = { ...cloud.forms };
  const mergedPoints = { ...cloud.points };
  let formConflicts = 0;
  let pointConflicts = 0;
  for (const [id, incoming] of Object.entries(local.forms)) {
    const existing = progressFor(cloud, id);
    if (!existing) {
      forms[id] = incoming;
      continue;
    }
    const first = prefer === "cloud" ? existing : incoming;
    const second = prefer === "cloud" ? incoming : existing;
    const rarity = first.rarity ?? second.rarity;
    const stellar = first.stellar ?? second.stellar;
    if (
      existing.owned !== incoming.owned ||
      (existing.rarity !== undefined &&
        incoming.rarity !== undefined &&
        existing.rarity !== incoming.rarity) ||
      (existing.stellar !== undefined &&
        incoming.stellar !== undefined &&
        existing.stellar !== incoming.stellar)
    )
      formConflicts++;
    forms[id] = {
      owned: first.owned,
      ...(rarity === undefined ? {} : { rarity }),
      ...(stellar === undefined ? {} : { stellar }),
    };
  }
  for (const [id, value] of Object.entries(local.points)) {
    const existing = pointsFor(cloud, id);
    if (existing !== undefined && existing !== value) pointConflicts++;
    if (existing === undefined || prefer === "local") mergedPoints[id] = value;
  }
  return {
    collection: { forms, points: mergedPoints },
    formConflicts,
    pointConflicts,
  };
}

export function changedEntries(before: Collection, after: Collection): Change {
  const change: Change = { epoch: 0, forms: {}, points: {} };
  for (const id of new Set([
    ...Object.keys(before.forms),
    ...Object.keys(after.forms),
  ])) {
    const old = progressFor(before, id);
    const next = progressFor(after, id);
    if (!sameForm(old, next)) change.forms[id] = { before: old, after: next };
  }
  for (const id of new Set([
    ...Object.keys(before.points),
    ...Object.keys(after.points),
  ])) {
    const old = pointsFor(before, id);
    const next = pointsFor(after, id);
    if (old !== next) change.points[id] = { before: old, after: next };
  }
  return change;
}
