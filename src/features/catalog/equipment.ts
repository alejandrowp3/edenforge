import { z } from "zod";
import { elements, stableId, weapons } from "./schema.ts";

// Static game facts for builds: Grastas, ores, weapons (including Manifest weapons), armor and badges.
// Player choices are not here. A saved build refers to these records by ID and by the catalog version it used.
//
// Rules shared with the character catalog:
// - An omitted optional field means unknown. `false`, `[]` and `0` are claims and need evidence.
// - Every record carries at least one evidence entry, and a `verification` that says how far it was checked.
// - Text is short and written in our own words. Do not paste page text, skill descriptions or images.
// - IDs are unique per domain only. A build refers to a record as `{ domain, id }`.
// - Category, tier and Manifest level are bounded labels, not enums: the game's real lists were not verified when
//   this was written, so a value outside any list we guessed must not fail validation or be coerced to the nearest one.

const text = z.string().trim().min(1).max(120);
const note = z.string().trim().min(1).max(300);
const isoDate = z.iso.date();
const sourceUrl = z.url({ protocol: /^https?$/ });

export const verification = ["verified", "reported", "unknown"] as const;
export const evidenceKinds = ["client", "official", "community"] as const;

// `client` is an observation in the Global game client by the owner. It needs no URL.
// `official` and `community` are pages, and need one.
export const evidenceSchema = z
  .strictObject({
    kind: z.enum(evidenceKinds),
    url: sourceUrl.optional(),
    observedOn: isoDate,
    gameVersion: z.string().trim().min(1).max(20).optional(),
    note: note.optional(),
  })
  .superRefine((entry, ctx) => {
    if (entry.kind !== "client" && entry.url === undefined)
      ctx.addIssue({
        code: "custom",
        message: "An official or community source needs a URL",
        path: ["url"],
      });
    if (entry.kind === "client" && entry.note === undefined)
      ctx.addIssue({
        code: "custom",
        message:
          "A client observation needs a note: which screen, what was seen",
        path: ["note"],
      });
    if (entry.kind !== "community" && entry.gameVersion === undefined)
      ctx.addIssue({
        code: "custom",
        message: "A client or official source needs the game version",
        path: ["gameVersion"],
      });
  });

const recordBase = {
  id: stableId,
  name: text,
  /** `verified`: checked in the Global client or an official source. `reported`: a community page only. */
  verification: z.enum(verification),
  evidence: z.array(evidenceSchema).min(1).max(6),
  /** The Global version that introduced it, when known. */
  releasedIn: z.string().trim().min(1).max(20).optional(),
  released: z.boolean().optional(),
};

const stat = z.strictObject({
  stat: text.max(40),
  value: z.number().finite().min(-9999).max(99999),
  unit: z.enum(["flat", "percent"]).optional(),
});

const personalityTags = z.array(text).max(20);

export const grastaSchema = z.strictObject({
  ...recordBase,
  /** Omitted when the category was not established. */
  category: stableId.optional(),
  tier: z.number().int().min(1).max(9).optional(),
  stats: z.array(stat).max(4).optional(),
  /** A short summary in our own words. */
  effect: note.optional(),
  /** Party Grasta: the effect reaches other characters who meet the conditions. */
  shared: z.boolean().optional(),
  awakened: z.boolean().optional(),
  /** Each list that is present is a verified restriction. An absent list means unknown. */
  restrictions: z
    .strictObject({
      weapons: z.array(z.enum(weapons)).max(weapons.length).optional(),
      elements: z.array(z.enum(elements)).max(elements.length).optional(),
      personalities: personalityTags.optional(),
      /** Character form IDs from the character catalog, for a character-specific Grasta. */
      forms: z.array(stableId).max(40).optional(),
    })
    .optional(),
});

export const oreSchema = z.strictObject({
  ...recordBase,
  effect: note.optional(),
});

export const weaponSchema = z.strictObject({
  ...recordBase,
  weaponType: z.enum(weapons).optional(),
  /** Set for a weapon that belongs to one character form. An ID in the character catalog. */
  formId: stableId.optional(),
  /** The Manifest level this weapon is. Omitted for a regular weapon whose level is unknown. */
  manifest: stableId.optional(),
  /** The Manifest level this weapon can reach (1 or 2). Omitted when unknown or when it has none. */
  manifestLevel: z.number().int().min(1).max(3).optional(),
  /** The True Manifest level this weapon can reach. Omitted when unknown or when it has none. */
  trueManifestLevel: z.number().int().min(1).max(3).optional(),
  /** Whether Weapon Tempering applies to this weapon. */
  tempering: z.boolean().optional(),
  atk: z.number().int().min(0).max(99999).optional(),
  matk: z.number().int().min(0).max(99999).optional(),
  effect: note.optional(),
});

export const armorSchema = z.strictObject({
  ...recordBase,
  armorType: z.enum(["ring", "bangle", "necklace"]).optional(),
  def: z.number().int().min(0).max(99999).optional(),
  mdef: z.number().int().min(0).max(99999).optional(),
  effect: note.optional(),
});

/** What the wiki files a badge under. Used to filter the picker; "other" covers the mixed ones. */
export const badgeCategories = [
  "stat",
  "skill",
  "ore",
  "exp-git",
  "resist",
  "element-resist",
  "other",
] as const;

export const badgeSchema = z.strictObject({
  ...recordBase,
  category: z.enum(badgeCategories).optional(),
  effect: note.optional(),
});

export const equipmentDomains = [
  "grastas",
  "ores",
  "weapons",
  "armor",
  "badges",
] as const;

export const equipmentSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    /** Content digest, set by the release tool. */
    version: stableId,
    /** `pilot` is owner-checked data kept outside the public build until its coverage is agreed. */
    scope: z.enum(["pilot", "local"]),
    /** The Global game version the entries were checked against. */
    reviewedThrough: z.string().trim().min(1).max(20),
    reviewDate: isoDate,
    grastas: z.array(grastaSchema).max(3000),
    ores: z.array(oreSchema).max(1000),
    weapons: z.array(weaponSchema).max(4000),
    armor: z.array(armorSchema).max(2000),
    badges: z.array(badgeSchema).max(2000),
  })
  .superRefine((file, ctx) => {
    for (const weapon of file.weapons)
      if (weapon.manifest && !weapon.formId)
        ctx.addIssue({
          code: "custom",
          message: "A Manifest weapon needs the form it belongs to",
          path: ["weapons", weapon.id, "formId"],
        });
    for (const domain of equipmentDomains) {
      const seen = new Set<string>();
      for (const record of file[domain]) {
        if (seen.has(record.id))
          ctx.addIssue({
            code: "custom",
            message: `Duplicate ${domain} ID`,
            path: [domain, record.id],
          });
        seen.add(record.id);
        if (record.released === false && record.releasedIn)
          ctx.addIssue({
            code: "custom",
            message: "releasedIn contradicts released: false",
            path: [domain, record.id, "releasedIn"],
          });
        // A verified record needs evidence that can be checked: a client observation or an official page.
        if (
          record.verification === "verified" &&
          !record.evidence.some((entry) => entry.kind !== "community")
        )
          ctx.addIssue({
            code: "custom",
            message:
              "Verified needs a client observation or an official source",
            path: [domain, record.id, "verification"],
          });
      }
    }
  });

export type Evidence = z.infer<typeof evidenceSchema>;
export type Grasta = z.infer<typeof grastaSchema>;
export type Weapon = z.infer<typeof weaponSchema>;
export type Armor = z.infer<typeof armorSchema>;
export type Ore = z.infer<typeof oreSchema>;
export type Badge = z.infer<typeof badgeSchema>;
export type EquipmentCatalog = z.infer<typeof equipmentSchema>;

/** Cross-catalog references that the schema cannot see. Returns a message for each dangling one. */
export function danglingReferences(
  file: EquipmentCatalog,
  formIds: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  for (const weapon of file.weapons)
    if (weapon.formId && !formIds.has(weapon.formId))
      problems.push(`weapons/${weapon.id}: unknown form ${weapon.formId}`);
  for (const grasta of file.grastas)
    for (const formId of grasta.restrictions?.forms ?? [])
      if (!formIds.has(formId))
        problems.push(`grastas/${grasta.id}: unknown form ${formId}`);
  return problems;
}
