// Copies the published artwork into a deployment folder, so the site serves it itself at /art/.
//   node scripts/stage-artwork.ts <portraits-dir> <icons-dir> <deploy-dir>
// Both sources stay under ignored research/ and <deploy-dir>/public/art is never committed. Stops on a missing file
// or a portrait that does not match the catalog revision, which the browser would otherwise cache for a year.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { catalogSchema } from "../src/features/catalog/schema.ts";

const icons = [
  ..."none fire earth wind water thunder shade crystal"
    .split(" ")
    .map((n) => "element-" + n),
  ..."staff sword katana ax lance bow fists hammer"
    .split(" ")
    .map((n) => "weapon-" + n),
  ..."bangle necklace ring".split(" ").map((n) => "armor-" + n),
  "alignment-light",
  "alignment-shadow",
];

const [portraitsDir, iconsDir, deployDir] = process.argv.slice(2);
assert.ok(
  portraitsDir && iconsDir && deployDir,
  "Usage: stage-artwork.ts <portraits-dir> <icons-dir> <deploy-dir>",
);

const catalog = catalogSchema.parse(
  JSON.parse(
    await readFile(
      path.join(deployDir, "public/data/characters.v1.json"),
      "utf8",
    ),
  ),
);
const target = path.join(deployDir, "public/art");
await mkdir(path.join(target, "icons"), { recursive: true });

let files = 0;
let bytes = 0;
async function copy(from: string, to: string) {
  await copyFile(from, path.join(target, to));
  files++;
  bytes += (await stat(from)).size;
}

for (const form of catalog.forms) {
  const key = form.portrait?.assetKey;
  if (!key || form.portrait?.disabled) continue;
  const thumbnail = await readFile(path.join(portraitsDir, key + ".webp"));
  assert.equal(
    createHash("sha256").update(thumbnail).digest("hex").slice(0, 16),
    form.portrait!.revision,
    "Portrait does not match the catalog revision: " + key,
  );
  for (const suffix of ["", ".card", ".artwork"])
    await copy(
      path.join(portraitsDir, key + suffix + ".webp"),
      key + suffix + ".webp",
    );
}
for (const name of icons)
  await copy(path.join(iconsDir, name + ".png"), "icons/" + name + ".png");

console.log(`${files} files, ${(bytes / 1e6).toFixed(1)} MB in ${target}`);
