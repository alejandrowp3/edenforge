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

export const buildSchema = z
  .strictObject({
    /** The equipment catalog version the catalog references were picked from. */
    catalogVersion: stableId.optional(),
    grastas: items(40).optional(),
    ores: items(20).optional(),
    weapon: equipmentReferenceSchema.nullable().optional(),
    armor: items(8).optional(),
    badges: items(8).optional(),
    notes: note.optional(),
  })
  .superRefine((build, ctx) => {
    const references = [
      ...(build.grastas ?? []),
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
    build.ores?.length ||
    build.weapon ||
    build.armor?.length ||
    build.badges?.length ||
    build.notes
  );
}

export const buildFields = [
  "grastas",
  "ores",
  "weapon",
  "armor",
  "badges",
] as const;
export type BuildField = (typeof buildFields)[number];

const entriesOf = (build: Build | undefined, field: BuildField) =>
  field === "weapon"
    ? build?.weapon
      ? [build.weapon]
      : []
    : (build?.[field] ?? []);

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

/**
 * Replace the typed names of one field from text, one name per line. Catalog references stay as they were, and a
 * name that is typed again keeps its note. Throws an Error with a message for the player when the text cannot be saved.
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
  const kept = entriesOf(build, field);
  const notes = new Map(
    kept.flatMap((entry) =>
      entry.kind === "user-defined" && entry.note
        ? [[entry.name, entry.note] as const]
        : [],
    ),
  );
  const typed: EquipmentReference[] = names.map((name) => ({
    kind: "user-defined",
    name,
    ...(notes.has(name) ? { note: notes.get(name) } : {}),
  }));
  const catalog = kept.filter((entry) => entry.kind === "catalog");
  const next = { ...build } as Build;
  if (field === "weapon") {
    if (typed.length > 1) throw new Error("A character carries one weapon.");
    const weapon = typed[0] ?? catalog[0];
    if (weapon) next.weapon = weapon;
    else delete next.weapon;
  } else {
    const list = [...catalog, ...typed];
    if (list.length) next[field] = list;
    else delete next[field];
  }
  const checked = buildSchema.safeParse(next);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    // Our own checks carry a sentence for the player; a bare schema limit does not.
    throw new Error(
      issue?.code === "custom"
        ? issue.message
        : `Too many entries for ${field}. Remove some and try again.`,
    );
  }
  return checked.data;
}

export type CatalogEdit =
  | {
      add: { domain: (typeof equipmentDomains)[number]; id: string };
      catalogVersion: string;
    }
  | { remove: string };

/**
 * Add or remove one catalog reference in a field. A weapon is replaced, a list gets the entry once. Typed names stay as
 * they were. Throws an Error with a message for the player when the result cannot be saved.
 */
export function withCatalogEdit(
  build: Build | undefined,
  field: BuildField,
  edit: CatalogEdit,
): Build {
  const kept = entriesOf(build, field);
  const next = { ...build } as Build;
  let list: EquipmentReference[];
  if ("add" in edit) {
    const reference: EquipmentReference = { kind: "catalog", ...edit.add };
    const without = kept.filter(
      (entry) =>
        !(entry.kind === "catalog" && entry.id === edit.add.id) &&
        field !== "weapon",
    );
    list = field === "weapon" ? [reference] : [...without, reference];
    next.catalogVersion = edit.catalogVersion;
  } else {
    list = kept.filter(
      (entry) => !(entry.kind === "catalog" && entry.id === edit.remove),
    );
  }
  if (field === "weapon") {
    if (list[0]) next.weapon = list[0];
    else delete next.weapon;
  } else if (list.length) next[field] = list;
  else delete next[field];
  const hasCatalog = [
    ...(next.grastas ?? []),
    ...(next.ores ?? []),
    ...(next.weapon ? [next.weapon] : []),
    ...(next.armor ?? []),
    ...(next.badges ?? []),
  ].some((entry) => entry.kind === "catalog");
  if (!hasCatalog) delete next.catalogVersion;
  const checked = buildSchema.safeParse(next);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw new Error(
      issue?.code === "custom"
        ? issue.message
        : `Too many entries for ${field}. Remove some and try again.`,
    );
  }
  return checked.data;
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
