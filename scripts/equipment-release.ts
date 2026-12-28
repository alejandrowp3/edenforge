import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  equipmentSchema,
  type Badge,
} from "../src/features/catalog/equipment.ts";
import { withOwnerBadges } from "./owner-badges.ts";

// Usage: node scripts/equipment-release.ts [--date YYYY-MM-DD]
// Merges the reviewed candidate files in research/equipment/ (written by equipment-import.ts) into the one file the
// app loads, public/data/equipment.v1.json. Offline; reads only local files. Every record stays `reported` with its
// community source until the owner verifies it. The version is a digest of the content, so a changed file is a
// changed version.
const root = resolve(import.meta.dirname, "..");
const input = join(root, "research", "equipment");
const output = join(root, "public", "data", "equipment.v1.json");
const at = process.argv.indexOf("--date");
const date =
  at > 0 ? process.argv[at + 1] : new Date().toISOString().slice(0, 10);

try {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? ""))
    throw new Error("--date must look like 2026-12-17.");
  const part = async (
    domain: "grastas" | "weapons" | "armor" | "ores" | "badges",
  ) => {
    const file = JSON.parse(
      await readFile(join(input, `${domain}.candidates.json`), "utf8"),
    ) as Record<string, unknown[]> & { reviewedThrough: string };
    return file;
  };
  const [grastas, weapons, armor, ores, badges] = await Promise.all([
    part("grastas"),
    part("weapons"),
    part("armor"),
    // Ores are optional: a release made before the first ore import simply has none.
    part("ores").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return { ores: [], reviewedThrough: "" };
      throw error;
    }),
    part("badges").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return { badges: [], reviewedThrough: "" };
      throw error;
    }),
  ]);
  const body = {
    schemaVersion: 1 as const,
    scope: "local" as const,
    reviewedThrough: grastas.reviewedThrough,
    reviewDate: date,
    grastas: grastas.grastas,
    ores: ores.ores,
    weapons: weapons.weapons,
    armor: armor.armor,
    badges: withOwnerBadges(badges.badges as Badge[]),
  };
  const digest = createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex")
    .slice(0, 12);
  const checked = equipmentSchema.parse({ ...body, version: `eq-${digest}` });
  await mkdir(join(root, "public", "data"), { recursive: true });
  await writeFile(output, JSON.stringify(checked));
  console.log(
    `${checked.grastas.length} grastas, ${checked.weapons.length} weapons, ${checked.armor.length} armor, ${checked.ores.length} ores, ${checked.badges.length} badges. Version ${checked.version}. Written to public/data/equipment.v1.json.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
