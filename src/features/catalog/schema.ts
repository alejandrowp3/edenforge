import { z } from "zod";

export const stableId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/);
export const styles = ["NS", "AS", "ES", "AC", "AC AS"] as const;
export const styleLabels = {
  NS: "Normal Style",
  AS: "Another Style",
  ES: "Extra Style",
  AC: "Alter Character",
  "AC AS": "Alter Another Style",
};
export const elements = [
  "fire",
  "water",
  "earth",
  "wind",
  "thunder",
  "shade",
  "crystal",
  "none",
] as const;
export const weapons = [
  "sword",
  "katana",
  "lance",
  "ax",
  "bow",
  "fists",
  "hammer",
  "staff",
] as const;
export const rarity = z.number().int().min(2).max(5);
const text = z.string().trim().min(1).max(120);
const sourceUrl = z.url({ protocol: /^https?$/ });
const lightShadow = z.enum(["light", "shadow"]);

export const portraitSchema = z.strictObject({
  source: z.union([sourceUrl, z.literal("local file")]),
  credit: text,
  revision: stableId,
  permission: text,
  assetKey: stableId.optional(),
  disabled: z.boolean().optional(),
});

export const formSchema = z.strictObject({
  id: stableId,
  identityId: stableId,
  name: text,
  alias: text.optional(),
  sourceId: stableId,
  style: z.enum(styles),
  elements: z.array(z.enum(elements)).max(elements.length),
  weapon: z.enum(weapons).optional(),
  armor: z.enum(["ring", "bangle", "necklace"]).optional(),
  lightShadow: lightShadow.optional(),
  personalities: z.array(text).max(40).default([]),
  stellar: z.boolean().optional(),
  rarities: z.array(rarity).min(1).max(4).optional(),
  portrait: portraitSchema.optional(),
});

export const catalogSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    version: stableId,
    scope: z.enum(["demo", "local"]),
    provenance: z.array(sourceUrl).min(1).max(24),
    forms: z.array(formSchema).min(1).max(2500),
  })
  .superRefine(({ forms }, ctx) => {
    const formIds = new Set<string>();
    const sourceIds = new Set<string>();
    const identities = new Map<
      string,
      { alter: boolean; alignment?: string }
    >();
    for (const form of forms) {
      if (formIds.has(form.id) || sourceIds.has(form.sourceId)) {
        ctx.addIssue({
          code: "custom",
          message: "Duplicate form or source ID",
          path: ["forms", form.id],
        });
      }
      formIds.add(form.id);
      sourceIds.add(form.sourceId);
      const prior = identities.get(form.identityId);
      const alter = form.style.startsWith("AC");
      if (
        prior &&
        (prior.alter !== alter ||
          (prior.alignment &&
            form.lightShadow &&
            prior.alignment !== form.lightShadow))
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Conflicting identity metadata",
          path: ["forms", form.id],
        });
      }
      identities.set(form.identityId, {
        alter,
        alignment: prior?.alignment ?? form.lightShadow,
      });
    }
  });

export type Form = z.infer<typeof formSchema>;
export type Catalog = z.infer<typeof catalogSchema>;
export const mirrorUrl =
  "https://github.com/handsomer89/another-tier-cn/blob/main/data/collection.json";
export const demoPath = "/data/characters.v1.json";
