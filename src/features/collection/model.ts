import { z } from "zod";
import { rarity, stableId } from "../catalog/schema.ts";

const formProgress = z.strictObject({
  owned: z.boolean(),
  stellar: z.boolean().optional(),
  rarity: rarity.optional(),
});
export const points = z.number().int().min(0).max(255);
const progressSchema = z
  .strictObject({
    forms: z.record(stableId, formProgress),
    points: z.record(stableId, points),
  })
  .superRefine((data, ctx) => {
    if (
      Object.keys(data.forms).length > 2500 ||
      Object.keys(data.points).length > 2500
    ) {
      ctx.addIssue({ code: "custom", message: "Too many collection entries." });
    }
  });

export const collectionSchema = z.strictObject({
  version: z.literal(1),
  collection: progressSchema,
});

export type Collection = z.infer<typeof progressSchema>;
export type FormProgress = z.infer<typeof formProgress>;
export const emptyCollection: Collection = { forms: {}, points: {} };
export const maxCollectionBytes = 512_000;
export const storageKey = "edenforge-collection";

export function progressFor(collection: Collection, id: string) {
  return Object.hasOwn(collection.forms, id) ? collection.forms[id] : undefined;
}

export function pointsFor(collection: Collection, id: string) {
  return Object.hasOwn(collection.points, id)
    ? collection.points[id]
    : undefined;
}

export function exportCollection(collection: Collection) {
  return JSON.stringify({ version: 1, collection }, null, 2);
}

export function readCollection(text: string) {
  if (new TextEncoder().encode(text).byteLength > maxCollectionBytes) {
    throw new Error("This collection file is too large.");
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  const result = collectionSchema.safeParse(input);
  if (!result.success)
    throw new Error(
      "This file uses an unsupported collection version or contains invalid progression data.",
    );
  return result.data.collection;
}

export function migrateCollection(
  state: unknown,
  version: number,
): { collection: Collection } {
  if (version !== 0)
    throw new Error("This saved collection uses a different storage version.");
  const { owned } = z
    .strictObject({ owned: z.array(stableId).max(2500) })
    .parse(state);
  return {
    collection: {
      forms: Object.fromEntries(owned.map((id) => [id, { owned: true }])),
      points: {},
    },
  };
}

export const storedStateSchema = z.strictObject({ collection: progressSchema });
