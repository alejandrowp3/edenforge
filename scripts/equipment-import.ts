import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { equipmentSchema } from "../src/features/catalog/equipment.ts";
import {
  importGrastas,
  parseExport,
  reportText,
  rowsOf,
} from "./equipment-import-lib.ts";
import { formResolver, wikiNameOverrides } from "./equipment-import-forms.ts";
import { importArmor } from "./equipment-import-armor.ts";
import { importBadges } from "./equipment-import-badges.ts";
import { importOres } from "./equipment-import-ores.ts";
import { importWeapons } from "./equipment-import-weapons.ts";

// Usage: node scripts/equipment-import.ts grastas|weapons|armor|ores|badges <export.json> --game-version 3.18.0 [--date 2026-12-17]
// Reads a file the owner downloaded. It never makes a network request. Output goes to research/equipment/, which is
// ignored by Git, so unreviewed wiki-derived data cannot reach a commit or a public build by accident.
const [domain, file, ...rest] = process.argv.slice(2);
const option = (name: string) => {
  const at = rest.indexOf(name);
  if (at < 0) return undefined;
  const value = rest[at + 1];
  if (value === undefined || value.startsWith("--"))
    throw new Error(`${name} needs a value.`);
  return value;
};

async function charactersResolver() {
  const file = resolve(
    import.meta.dirname,
    "..",
    "public",
    "data",
    "characters.v1.json",
  );
  const { forms } = JSON.parse(await readFile(file, "utf8")) as {
    forms: { id: string; name: string; alias?: string; style: string }[];
  };
  return formResolver(forms, wikiNameOverrides);
}

try {
  if (
    !["grastas", "weapons", "armor", "ores", "badges"].includes(domain ?? "") ||
    !file
  )
    throw new Error(
      "Usage: node scripts/equipment-import.ts grastas|weapons|armor|ores|badges <export.json> --game-version <version> [--date YYYY-MM-DD]",
    );
  const gameVersion = option("--game-version");
  if (!gameVersion)
    throw new Error(
      "Pass --game-version (the Global version the export was read against).",
    );
  const date = option("--date") ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error("--date must look like 2026-12-17.");
  if (gameVersion.length > 20) throw new Error("--game-version is too long.");
  const text = await readFile(resolve(file), "utf8");
  // The badge list is page text in a MediaWiki export, not a Cargo table.
  const rows = domain === "badges" ? [] : rowsOf(parseExport(text));
  const result =
    domain === "badges"
      ? importBadges(text, { observedOn: date })
      : domain === "weapons"
        ? importWeapons(rows, { observedOn: date })
        : domain === "ores"
          ? importOres(rows, { observedOn: date })
          : domain === "armor"
            ? importArmor(rows, { observedOn: date })
            : importGrastas(rows, {
                observedOn: date,
                resolveForm: await charactersResolver(),
              });
  const catalog = equipmentSchema.parse({
    schemaVersion: 1,
    version: `import-${domain}-${date.replaceAll("-", "")}`,
    scope: "local",
    reviewedThrough: gameVersion,
    reviewDate: date,
    grastas: domain === "grastas" ? result.records : [],
    ores: domain === "ores" ? result.records : [],
    weapons: domain === "weapons" ? result.records : [],
    armor: domain === "armor" ? result.records : [],
    badges: domain === "badges" ? result.records : [],
  });
  const out = resolve(import.meta.dirname, "..", "research", "equipment");
  await mkdir(out, { recursive: true });
  await writeFile(
    join(out, `${domain}.candidates.json`),
    JSON.stringify(catalog, null, 2) + "\n",
  );
  await writeFile(
    join(out, `${domain}.report.md`),
    reportText(
      result,
      (result as { total?: number }).total ?? rows.length,
      domain === "weapons"
        ? "Weapon"
        : domain === "armor"
          ? "Armor"
          : domain === "ores"
            ? "Ore"
            : domain === "badges"
              ? "Badge"
              : "Grasta",
    ),
  );
  console.log(
    `${result.records.length} candidates, ${result.skipped.length} skipped, ${result.flags.length} flags. Written to research/equipment/.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
