import { armorSchema, type Armor } from "../src/features/catalog/equipment.ts";
import {
  fingerprint,
  flag,
  plain,
  slug,
  whole,
  type CargoRow,
  type ImportOptions,
  type ImportResult,
} from "./equipment-import-lib.ts";

// Turns an export of the wiki's Cargo `Armor` table into candidate records. Offline, like the other importers.
//
// Kept: name, type (ring, bangle, necklace), DEF, MDEF, and whether it is unreleased. Left out on purpose: Obtain
// (prose), Level, and Git (meaning not established). The table has no game ID, so the ID comes from the wiki page title.
// Everything is `reported`; nothing is `verified`.

const mapped = new Set([
  "_pageName",
  "Page",
  "Type",
  "Name",
  "Def",
  "MDef",
  "Unreleased",
]);
const types = ["ring", "bangle", "necklace"] as const;

export function importArmor(
  rows: CargoRow[],
  { observedOn, baseUrl = "https://anothereden.wiki" }: ImportOptions,
): ImportResult<Armor> {
  const result: ImportResult<Armor> = {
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
  const built: { row: number; record: Armor }[] = [];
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
    // The wiki page title is unique per item (two different "Spirit Ring" items have different pages), so it is the
    // identity. The name is the fallback when the export has no page.
    const title = plain(row._pageName ?? row.Page);
    if (title.leftover)
      return result.skipped.push({
        row: at,
        reason: `The page title still has markup after cleaning: "${title.text.slice(0, 60)}".`,
      });
    const pageTitle = title.text;
    const id =
      slug(pageTitle) ||
      slug(name.text) ||
      `a-${fingerprint(pageTitle || name.text)}`;
    const typed = plain(row.Type).text.toLowerCase().replace(/\s+/g, "");
    const rawType = typed === "bracelet" ? "bangle" : typed;
    if (typed === "bracelet")
      result.flags.push(`Row ${at}: type "bracelet" was read as bangle.`);
    const armorType = (types as readonly string[]).includes(rawType)
      ? (rawType as (typeof types)[number])
      : undefined;
    if (rawType && !armorType)
      badTypes.set(rawType, (badTypes.get(rawType) ?? 0) + 1);
    const def = whole(row.Def);
    const mdef = whole(row.MDef);
    for (const [column, value, raw] of [
      ["Def", def, row.Def],
      ["MDef", mdef, row.MDef],
    ] as const)
      if (String(raw ?? "").trim() && value === undefined)
        result.flags.push(
          `Row ${at}: ${column} is not a whole number and was left out.`,
        );
    const unreleased = flag(row.Unreleased, "Unreleased", at, result.flags);
    const page = plain(row._pageName ?? row.Page).text;
    const url = page
      ? `${baseUrl}/w/${encodeURIComponent(page.replace(/ /g, "_"))}`
      : `${baseUrl}/w/Special:CargoTables/Armor`;
    const parsed = armorSchema.safeParse({
      id,
      name: name.text,
      verification: "reported",
      evidence: [{ kind: "community", url, observedOn }],
      ...(armorType ? { armorType } : {}),
      ...(def === undefined ? {} : { def }),
      ...(mdef === undefined ? {} : { mdef }),
      ...(unreleased === undefined ? {} : { released: !unreleased }),
    });
    if (!parsed.success)
      return result.skipped.push({
        row: at,
        reason: parsed.error.issues[0]?.message ?? "Does not fit the schema.",
      });
    built.push({ row: at, record: parsed.data });
  });

  // Identical rows merge. Different armor under one page title is left out for the owner to resolve.
  const byId = new Map<string, typeof built>();
  for (const entry of built)
    byId.set(entry.record.id, [...(byId.get(entry.record.id) ?? []), entry]);
  let merged = 0;
  for (const group of byId.values()) {
    const distinct = new Set(
      group.map((entry) => JSON.stringify(entry.record)),
    );
    merged += group.length - distinct.size;
    if (distinct.size > 1) {
      const rowsList = group.map((entry) => entry.row);
      result.skipped.push({
        row: rowsList[0],
        reason: `"${group[0].record.name}": ${group.length} rows (${rowsList.slice(0, 8).join(", ")}) share an ID but differ; all were left out for you to resolve.`,
      });
    } else result.records.push(group[0].record);
  }
  if (merged)
    result.flags.push(
      `${merged} rows repeated an earlier row exactly and were merged.`,
    );
  for (const [type, count] of badTypes)
    result.flags.push(
      `Armor type "${type.slice(0, 30)}" is not one we model; left out on ${count} rows.`,
    );
  return result;
}
