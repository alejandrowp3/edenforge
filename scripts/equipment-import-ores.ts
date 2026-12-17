import { oreSchema, type Ore } from "../src/features/catalog/equipment.ts";
import { oreEffects } from "./ore-effects.ts";
import {
  fingerprint,
  plain,
  slug,
  type CargoRow,
  type ImportOptions,
  type ImportResult,
} from "./equipment-import-lib.ts";

// Turns an export of the wiki's Cargo `InventoryItems` table, filtered to Type "Grasta Upgrade Item", into candidate
// ore records. Offline, like the other importers.
//
// Kept: the name and the page it came from. The effect comes from scripts/ore-effects.ts, written in our own words.
// Left out on purpose: Description (wiki prose), Obtain (prose), Image, Id and Class (empty in the export). The wiki does not say
// which Grasta types an ore applies to, so no restriction is recorded. Everything is `reported`.

const mapped = new Set([
  "_pageName",
  "Page",
  "Name",
  "Type",
  "Id",
  "Image",
  "Description",
  "Class",
  "Obtain",
]);
/** "+" and a trailing "-" tell two ores apart (Enemy Encounters+ / Enemy Encounters-), so they are spelled out. */
const spelled = (value: string) =>
  value.replace(/\+/g, " plus ").replace(/-(?=\s|$)/g, " minus ");
const oreType = "grasta upgrade item";
/** Same type on the wiki, but not something a Grasta carries. */
const notEquippable: Record<string, string> = {
  "reversion-ore":
    "removes an ore from an upgraded Grasta; it is consumed, not equipped",
};

export function importOres(
  rows: CargoRow[],
  { observedOn, baseUrl = "https://anothereden.wiki" }: ImportOptions,
): ImportResult<Ore> {
  const result: ImportResult<Ore> = {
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
  const seen = new Map<string, number>();
  rows.forEach((row, index) => {
    const at = index + 1;
    const type = plain(row.Type).text.toLowerCase();
    if (type !== oreType)
      return result.skipped.push({
        row: at,
        reason: `Type "${type.slice(0, 40)}" is not a Grasta upgrade item.`,
      });
    const name = plain(row.Name);
    if (!name.text) return result.skipped.push({ row: at, reason: "No name." });
    if (name.leftover)
      return result.skipped.push({
        row: at,
        reason: `The name still has markup after cleaning: "${name.text.slice(0, 60)}".`,
      });
    const page = plain(row._pageName ?? row.Page).text;
    const id =
      slug(spelled(page)) ||
      slug(spelled(name.text)) ||
      `o-${fingerprint(page || name.text)}`;
    if (notEquippable[id])
      return result.skipped.push({
        row: at,
        reason: `${name.text}: ${notEquippable[id]}.`,
      });
    if (seen.has(id))
      return result.skipped.push({
        row: at,
        reason: `"${name.text}" repeats row ${seen.get(id)}.`,
      });
    const url = page
      ? `${baseUrl}/w/${encodeURIComponent(page.replace(/ /g, "_"))}`
      : `${baseUrl}/w/Special:CargoTables/InventoryItems`;
    const parsed = oreSchema.safeParse({
      id,
      name: name.text,
      verification: "reported",
      evidence: [{ kind: "community", url, observedOn }],
      ...(oreEffects[id] ? { effect: oreEffects[id] } : {}),
    });
    if (!parsed.success)
      return result.skipped.push({
        row: at,
        reason: parsed.error.issues[0]?.message ?? "Does not fit the schema.",
      });
    seen.set(id, at);
    if (!oreEffects[id])
      result.flags.push(`Row ${at}: ${name.text} has no effect written yet.`);
    result.records.push(parsed.data);
  });
  return result;
}
