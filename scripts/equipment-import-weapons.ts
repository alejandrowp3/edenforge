import {
  weaponSchema,
  type Weapon,
} from "../src/features/catalog/equipment.ts";
import { weapons } from "../src/features/catalog/schema.ts";
import {
  flag,
  plain,
  slug,
  whole,
  type CargoRow,
  type ImportOptions,
  type ImportResult,
} from "./equipment-import-lib.ts";

// Turns an export of the wiki's Cargo `Weapons` table into candidate records. Offline, like the Grasta importer.
//
// Kept: the game's weapon ID, name, weapon type, ATK, MATK, and whether it is unreleased. Also kept: the Manifest level (MLevel) and True
// Manifest level (TLevel), as the owner confirmed their meaning. Left out on purpose: Obtain (prose), Level, Git (meaning
// not established), the Manifest dates, and mTrueUnreleased. Which character form a Manifest weapon belongs to is not in
// this table, so no weapon is marked as belonging to a form. Everything is `reported`; nothing is `verified`.

const mapped = new Set([
  "_pageName",
  "Page",
  "Id",
  "Type",
  "Name",
  "Atk",
  "MAtk",
  "Unreleased",
  "MLevel",
  "TLevel",
]);
const synonyms: Record<string, (typeof weapons)[number]> = {
  axe: "ax",
  fist: "fists",
  staves: "staff",
};

export function importWeapons(
  rows: CargoRow[],
  { observedOn, baseUrl = "https://anothereden.wiki" }: ImportOptions,
): ImportResult<Weapon> {
  const result: ImportResult<Weapon> = {
    records: [],
    skipped: [],
    flags: [],
    unmapped: [
      ...new Set(
        rows.flatMap((row) =>
          Object.keys(row).filter((key) => !mapped.has(key)),
        ),
      ),
    ].sort(),
  };
  const built: { row: number; record: Weapon }[] = [];
  let merged = 0;
  const badTypes = new Map<string, number>();

  rows.forEach((row, index) => {
    const at = index + 1;
    const name = plain(row.Name);
    if (!name.text) return result.skipped.push({ row: at, reason: "No name." });
    if (name.leftover)
      return result.skipped.push({
        row: at,
        reason: `The name still has markup after cleaning: "${name.text.slice(0, 60)}".`,
      });
    // The game's own ID is the stable identity. Without one, fall back to the name.
    const gameId = String(row.Id ?? "").trim();
    const id = slug(gameId) || slug(name.text);
    if (!id) return result.skipped.push({ row: at, reason: "No usable ID." });

    const rawType = plain(row.Type).text.toLowerCase().replace(/\s+/g, "");
    const type = synonyms[rawType] ?? rawType;
    const weaponType = (weapons as readonly string[]).includes(type)
      ? (type as (typeof weapons)[number])
      : undefined;
    if (rawType && !weaponType)
      badTypes.set(rawType, (badTypes.get(rawType) ?? 0) + 1);
    const atk = whole(row.Atk);
    const matk = whole(row.MAtk);
    for (const [column, value, raw] of [
      ["Atk", atk, row.Atk],
      ["MAtk", matk, row.MAtk],
    ] as const)
      if (String(raw ?? "").trim() && value === undefined)
        result.flags.push(
          `Row ${at}: ${column} is not a whole number and was left out.`,
        );
    // The owner confirmed MLevel is the Manifest level and TLevel the True Manifest level. 0 or empty means none is
    // recorded, so it is left out rather than claimed. Which character form the weapon belongs to is not in this table.
    const manifestLevel = whole(row.MLevel);
    const trueManifestLevel = whole(row.TLevel);
    const unreleased = flag(row.Unreleased, "Unreleased", at, result.flags);
    const page = plain(row._pageName ?? row.Page).text;
    const url = page
      ? `${baseUrl}/w/${encodeURIComponent(page.replace(/ /g, "_"))}`
      : `${baseUrl}/w/Special:CargoTables/Weapons`;
    const parsed = weaponSchema.safeParse({
      id,
      name: name.text,
      verification: "reported",
      evidence: [{ kind: "community", url, observedOn }],
      ...(weaponType ? { weaponType } : {}),
      ...(atk === undefined ? {} : { atk }),
      ...(matk === undefined ? {} : { matk }),
      ...(manifestLevel && manifestLevel > 0 ? { manifestLevel } : {}),
      ...(trueManifestLevel && trueManifestLevel > 0
        ? { trueManifestLevel }
        : {}),
      ...(unreleased === undefined ? {} : { released: !unreleased }),
    });
    if (!parsed.success)
      return result.skipped.push({
        row: at,
        reason: parsed.error.issues[0]?.message ?? "Does not fit the schema.",
      });
    built.push({ row: at, record: parsed.data });
  });

  // The wiki's game ID is not unique: a Reforged version, an "II" upgrade or a sibling weapon can reuse it. Identical
  // rows merge. Every ID carries the name, so each weapon stays separate and a new sibling never renames another.
  const byId = new Map<string, typeof built>();
  for (const entry of built)
    byId.set(entry.record.id, [...(byId.get(entry.record.id) ?? []), entry]);
  const ids = new Set<string>();
  const sharedIds = new Set<string>();
  for (const [base, group] of byId) {
    const distinct = new Map<string, (typeof built)[number]>();
    for (const entry of group) {
      const key = JSON.stringify(entry.record);
      if (distinct.has(key)) merged += 1;
      else distinct.set(key, entry);
    }
    for (const entry of distinct.values()) {
      // Always name-qualified: a sibling released later must not rename an existing weapon's ID.
      const id = `${base}-${slug(entry.record.name)}`
        .slice(0, 80)
        .replace(/-+$/, "");
      if (distinct.size > 1) sharedIds.add(base);
      if (ids.has(id)) {
        result.skipped.push({
          row: entry.row,
          reason: `ID ${id} came out twice after names were added; left out for you to resolve.`,
        });
        continue;
      }
      ids.add(id);
      result.records.push({ ...entry.record, id });
    }
  }
  if (merged)
    result.flags.push(
      `${merged} rows repeated an earlier row exactly and were merged.`,
    );
  if (sharedIds.size)
    result.flags.push(
      `${sharedIds.size} game IDs are shared by more than one weapon (Reforged versions, upgrades, siblings): ${[...sharedIds].slice(0, 6).join(", ")}${sharedIds.size > 6 ? ", …" : ""}.`,
    );
  for (const [type, count] of badTypes)
    result.flags.push(
      `Weapon type "${type.slice(0, 30)}" is not one we model; left out on ${count} rows.`,
    );
  return result;
}
