/** Optional, offline. Only normalized coordinates for published revisions leave this step. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { format } from "prettier";

// Integral image of local contrast in opaque regions, biased toward the upper centre.
// Find the strongest 21px square on a 128px grid in constant time per candidate.
async function framing(path) {
  const data = await sharp(path)
    .resize(128, 128, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const sum = new Float32Array(129 * 129);
  for (let y = 1; y < 126; y++)
    for (let x = 1; x < 126; x++) {
      const p = (y * 128 + x) * 4,
        i = (y + 1) * 129 + x + 1;
      const contrast =
        Math.abs(data[p] - data[p + 4]) +
        Math.abs(data[p + 1] - data[p + 513]) +
        Math.abs(data[p + 2] - data[p + 6]);
      const weight =
        data[p + 3] > 204
          ? Math.min(195, contrast) * Math.exp(-(((y - 33) / 32) ** 2))
          : 0;
      sum[i] = sum[i - 1] + sum[i - 129] - sum[i - 130] + weight;
    }
  let best = 0,
    center = [50, 32];
  for (let y = 17; y < 58; y++)
    for (let x = 29; x < 102; x++) {
      const i = (y + 11) * 129 + x + 11;
      const score =
        (sum[i] - sum[i - 21] - sum[i - 21 * 129] + sum[i - 21 * 130]) *
        Math.exp(-(((x - 64) / 48) ** 2));
      if (score > best) {
        best = score;
        center = [Math.round(x / 1.28), Math.round(y / 1.28)];
      }
    }
  return center;
}

const { forms } = JSON.parse(
  readFileSync("public/data/characters.v1.json", "utf8"),
);
const focus = {};
for (const { id, portrait } of forms) {
  if (!portrait || portrait.disabled) continue;
  const key = portrait.assetKey ?? id;
  if (!/^[a-z0-9-]+$/.test(key)) throw Error("Invalid asset key");
  focus[portrait.revision] = await framing(
    join(
      process.argv[2] ?? "research/generated/portraits",
      key + ".artwork.webp",
    ),
  );
}
writeFileSync(
  "src/features/catalog/portrait-focus.json",
  await format(JSON.stringify(focus), { parser: "json" }),
);
