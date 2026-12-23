import { z } from "zod";
import { stableId } from "../catalog/schema.ts";
import { equipmentDomains } from "../catalog/equipment.ts";

// What one character carries in a team: Grastas, ores, weapon, armor and badges.
//
// A build is a player's plan, not game data. It never says how many Grasta slots a character has or what an item
// does; those facts live in the equipment catalog, and only as far as the owner verified them. The limits below are
// defensive ceilings against oversized input, not game rules.
//
// Like Sidekicks, an item is either a reference into the equipment catalog or a name the player typed. A typed name
// never resolves as a catalog ID. That lets a build be written and shared before the catalog has the item, and a
// reference to an item the catalog later drops stays readable as a historical reference.

const label = z.string().trim().min(1).max(120);
const note = z.string().trim().min(1).max(1000);

export const equipmentReferenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("catalog"),
    domain: z.enum(equipmentDomains),
    id: stableId,
  }),
  z.strictObject({
    kind: z.literal("user-defined"),
    name: label,
    note: note.optional(),
  }),
]);

const items = (max: number) => z.array(equipmentReferenceSchema).max(max);

/** The ore a Grasta carries. Optional on every Grasta: no ore, Dormant Ore and an effect ore are three different states. */
export const oreReferenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("catalog"),
    domain: z.literal("ores"),
    id: stableId,
  }),
  z.strictObject({
    kind: z.literal("user-defined"),
    name: label,
    note: note.optional(),
  }),
]);

/** A Grasta in the build, with the ore it carries when the player recorded one. */
export const grastaEntrySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("catalog"),
    domain: z.enum(equipmentDomains),
    id: stableId,
    ore: oreReferenceSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("user-defined"),
    name: label,
    note: note.optional(),
    ore: oreReferenceSchema.optional(),
  }),
]);

export const buildSchema = z
  .strictObject({
    /** The equipment catalog version the catalog references were picked from. */
    catalogVersion: stableId.optional(),
    /** The regular Grasta slots. Each entry may carry its own ore. */
    grastas: z.array(grastaEntrySchema).max(40).optional(),
    /** The character's own Valor Chant Grasta or a generic special one. It has no ore. */
    special: equipmentReferenceSchema.optional(),
    /** Ores recorded before an ore belonged to a Grasta. Kept readable; the editor no longer adds to it. */
    ores: items(20).optional(),
    weapon: equipmentReferenceSchema.nullable().optional(),
    armor: items(8).optional(),
    badges: items(8).optional(),
    notes: note.optional(),
  })
  .superRefine((build, ctx) => {
    const references = [
      ...(build.grastas ?? []),
      ...(build.grastas ?? []).flatMap((grasta) =>
        grasta.ore ? [grasta.ore] : [],
      ),
      ...(build.special ? [build.special] : []),
      ...(build.ores ?? []),
      ...(build.weapon ? [build.weapon] : []),
      ...(build.armor ?? []),
      ...(build.badges ?? []),
    ];
    if (
      new TextEncoder().encode(JSON.stringify(build)).byteLength > maxBuildBytes
    )
      ctx.addIssue({
        code: "custom",
        message:
          "This build is too large to share. Shorten the notes or the lists.",
      });
    if (
      !build.catalogVersion &&
      references.some((reference) => reference.kind === "catalog")
    )
      ctx.addIssue({
        code: "custom",
        message: "Catalog references need the catalog version they came from",
        path: ["catalogVersion"],
      });
    const domainOf: [keyof typeof build, (typeof equipmentDomains)[number]][] =
      [
        ["grastas", "grastas"],
        ["ores", "ores"],
        ["armor", "armor"],
        ["badges", "badges"],
      ];
    for (const [field, domain] of domainOf)
      for (const [index, reference] of (
        (build[field] as
          z.infer<typeof equipmentReferenceSchema>[] | undefined) ?? []
      ).entries())
        if (reference.kind === "catalog" && reference.domain !== domain)
          ctx.addIssue({
            code: "custom",
            message: `A ${field} entry cannot reference ${reference.domain}`,
            path: [field, index, "domain"],
          });
    if (build.special?.kind === "catalog" && build.special.domain !== "grastas")
      ctx.addIssue({
        code: "custom",
        message: "The special Grasta must reference the grastas domain",
        path: ["special", "domain"],
      });
    if (build.weapon?.kind === "catalog" && build.weapon.domain !== "weapons")
      ctx.addIssue({
        code: "custom",
        message: "The weapon must reference the weapons domain",
        path: ["weapon", "domain"],
      });
  });

// A readable bound on one build. The guarantee that a team can be shared is the total size check in `teamSchema`,
// not this number.
export const maxBuildBytes = 5000;

export type Build = z.infer<typeof buildSchema>;
export type EquipmentReference = z.infer<typeof equipmentReferenceSchema>;

/** An empty build is no build. Keeps saved teams free of `build: {}`. */
export function isEmptyBuild(build: Build | undefined): boolean {
  if (!build) return true;
  return !(
    build.grastas?.length ||
    build.special ||
    build.ores?.length ||
    build.weapon ||
    build.armor?.length ||
    build.badges?.length ||
    build.notes
  );
}

export const buildFields = [
  "grastas",
  "special",
  "ores",
  "weapon",
  "armor",
  "badges",
] as const;
export type BuildField = (typeof buildFields)[number];

/** A field that holds exactly one item instead of a list. */
const isSingle = (field: BuildField): field is "weapon" | "special" =>
  field === "weapon" || field === "special";

const entriesOf = (
  build: Build | undefined,
  field: BuildField,
): EquipmentReference[] => {
  if (isSingle(field)) return build?.[field] ? [build[field]!] : [];
  return build?.[field] ?? [];
};

/** The names the player typed in one field, one per line. Catalog references are kept apart and not listed. */
export function typedLines(
  build: Build | undefined,
  field: BuildField,
): string {
  return entriesOf(build, field)
    .flatMap((entry) => (entry.kind === "user-defined" ? [entry.name] : []))
    .join("\n");
}

/** How many entries of a field come from the catalog, which the typed-text editor leaves alone. */
export function catalogCount(build: Build | undefined, field: BuildField) {
  return entriesOf(build, field).filter((entry) => entry.kind === "catalog")
    .length;
}

type Entry = EquipmentReference & { ore?: OreReference };
export type OreReference = z.infer<typeof oreReferenceSchema>;

/** Our own checks carry a sentence for the player; a bare schema limit does not. */
function checked(next: Build, field: string): Build {
  const hasCatalog = [
    ...(next.grastas ?? []),
    ...(next.grastas ?? []).flatMap((grasta) =>
      grasta.ore ? [grasta.ore] : [],
    ),
    ...(next.special ? [next.special] : []),
    ...(next.ores ?? []),
    ...(next.weapon ? [next.weapon] : []),
    ...(next.armor ?? []),
    ...(next.badges ?? []),
  ].some((entry) => entry.kind === "catalog");
  if (!hasCatalog) delete next.catalogVersion;
  const result = buildSchema.safeParse(next);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      issue?.code === "custom"
        ? issue.message
        : `Too many entries for ${field}. Remove some and try again.`,
    );
  }
  return result.data;
}

const setField = (build: Build, field: BuildField, list: Entry[]) => {
  const target = build as Record<string, unknown>;
  if (isSingle(field)) {
    if (list[0]) target[field] = list[0];
    else delete target[field];
  } else if (list.length) target[field] = list;
  else delete target[field];
};

/**
 * Replace the typed names of one field from text, one name per line. Catalog references stay as they were, and a
 * name that is typed again keeps its note and, for a Grasta, its ore. Throws an Error with a message for the player
 * when the text cannot be saved.
 */
export function withTypedLines(
  build: Build | undefined,
  field: BuildField,
  text: string,
): Build {
  const names = [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  if (names.some((name) => name.length > 120))
    throw new Error("Each name can be up to 120 characters.");
  const kept = entriesOf(build, field) as Entry[];
  const notes = new Map(
    kept.flatMap((entry) =>
      entry.kind === "user-defined" && entry.note
        ? [[entry.name, entry.note] as const]
        : [],
    ),
  );
  const ores = new Map(
    kept.flatMap((entry) =>
      entry.kind === "user-defined" && entry.ore
        ? [[entry.name, entry.ore] as const]
        : [],
    ),
  );
  const typed: Entry[] = names.map((name) => ({
    kind: "user-defined",
    name,
    ...(notes.has(name) ? { note: notes.get(name) } : {}),
    ...(ores.has(name) ? { ore: ores.get(name) } : {}),
  }));
  const catalog = kept.filter((entry) => entry.kind === "catalog");
  const next = { ...build } as Build;
  if (isSingle(field)) {
    if (typed.length > 1)
      throw new Error(
        field === "weapon"
          ? "A character carries one weapon."
          : "A character carries one special Grasta.",
      );
    setField(next, field, [typed[0] ?? catalog[0]].filter(Boolean) as Entry[]);
  } else setField(next, field, [...catalog, ...typed]);
  return checked(next, field);
}

export type CatalogEdit =
  | {
      add: { domain: (typeof equipmentDomains)[number]; id: string };
      catalogVersion: string;
      /** The entry of a list the new one takes the place of. */
      instead?: EquipmentReference;
    }
  | { typed: string; instead: EquipmentReference }
  | { remove: string };

const sameEntry = (a: EquipmentReference, b: EquipmentReference) =>
  a.kind === "catalog"
    ? b.kind === "catalog" && a.id === b.id
    : b.kind === "user-defined" && a.name === b.name;

/**
 * Add, replace or remove one entry in a field. A weapon or special Grasta is replaced, a list gets the entry once
 * (adding one that is already there changes nothing, so its ore stays). With `instead` the new entry takes the slot of
 * the old one in the same edit, and the old one's ore goes with it. Everything else stays as it was. Throws an Error
 * with a message for the player when the result cannot be saved.
 */
export function withCatalogEdit(
  build: Build | undefined,
  field: BuildField,
  edit: CatalogEdit,
): Build {
  const kept = entriesOf(build, field) as Entry[];
  const next = { ...build } as Build;
  let list: Entry[];
  if (!("remove" in edit)) {
    let reference: Entry;
    if ("add" in edit) {
      next.catalogVersion = edit.catalogVersion;
      reference = { kind: "catalog", ...edit.add };
    } else {
      const name = edit.typed.trim();
      if (!name) throw new Error("Type a name.");
      if (name.length > 120)
        throw new Error("Each name can be up to 120 characters.");
      reference = { kind: "user-defined", name };
    }
    const { instead } = edit;
    const there = kept.some((entry) => sameEntry(entry, reference));
    if (isSingle(field)) list = [reference];
    else if (instead) {
      if (!kept.some((entry) => sameEntry(entry, instead)))
        throw new Error(
          "The item you are changing is no longer in this build. Go back and choose its slot again.",
        );
      if (sameEntry(instead, reference)) list = kept;
      else
        list = kept.flatMap((entry) =>
          sameEntry(entry, instead) ? (there ? [] : [reference]) : [entry],
        );
    } else list = there ? kept : [...kept, reference];
  } else {
    list = kept.filter(
      (entry) => !(entry.kind === "catalog" && entry.id === edit.remove),
    );
  }
  setField(next, field, list);
  return checked(next, field);
}

export type OreEdit =
  { add: { id: string }; catalogVersion: string } | { typed: string } | null;

/**
 * Set, replace or clear the ore of the Grasta at `index` in the build's list. `null` clears it, which is the "no ore"
 * state and different from picking Dormant Ore. Throws an Error with a message for the player when it cannot be saved.
 */
export function withGrastaOre(
  build: Build | undefined,
  index: number,
  edit: OreEdit,
): Build {
  const grastas = [...(build?.grastas ?? [])];
  const current = grastas[index];
  if (!current) throw new Error("There is no Grasta in that slot.");
  const entry = { ...current } as Entry;
  delete entry.ore;
  const next = { ...build } as Build;
  if (edit && "add" in edit) {
    entry.ore = { kind: "catalog", domain: "ores", id: edit.add.id };
    next.catalogVersion = edit.catalogVersion;
  } else if (edit) {
    const name = edit.typed.trim();
    if (!name) throw new Error("Type the name of the ore.");
    if (name.length > 120)
      throw new Error("Each name can be up to 120 characters.");
    entry.ore = { kind: "user-defined", name };
  }
  grastas[index] = entry as (typeof grastas)[number];
  next.grastas = grastas;
  return checked(next, "grastas");
}

/** The ore of the Grasta at `index`, or undefined when it carries none. */
export function grastaOre(
  build: Build | undefined,
  index: number,
): OreReference | undefined {
  return build?.grastas?.[index]?.ore;
}

/** The catalog references of one field, in order. */
export function catalogEntries(build: Build | undefined, field: BuildField) {
  return entriesOf(build, field).flatMap((entry) =>
    entry.kind === "catalog" ? [entry] : [],
  );
}

/** Every entry of one field in order, catalog references and typed names together. */
export function buildEntries(
  build: Build | undefined,
  field: BuildField,
): EquipmentReference[] {
  return entriesOf(build, field);
}
