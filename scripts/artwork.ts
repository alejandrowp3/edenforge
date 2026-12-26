// Maps published artwork onto the public demo catalog.
//   node scripts/artwork.ts <local-catalog.json> <artwork-manifest.json>
// The local catalog and the manifest stay under ignored research/. The public catalog receives only the
// provider-neutral asset key, source, credit, revision and the recorded publication decision.
import assert from "node:assert/strict";
import { z } from "zod";
import {
  catalogSchema,
  portraitSchema,
} from "../src/features/catalog/schema.ts";
import {
  atomicWrite,
  publicPath,
  readJson,
  versionCatalog,
} from "./catalog-lib.ts";

// Decision for newly published portraits. Earlier ones keep the decision recorded with them.
export const publicationPermission =
  "Owner-authorized publication 2026-12-26; third-party rights not verified";

const [localFile, manifestFile] = process.argv.slice(2);
assert.ok(
  localFile && manifestFile,
  "Usage: artwork.ts <local-catalog> <manifest>",
);

const local = z
  .object({ catalog: catalogSchema })
  .parse(await readJson(localFile, 10_000_000));
const manifest = z
  .object({
    rows: z.array(
      z.object({
        formId: z.string(),
        revision: z.string(),
        credit: z.string(),
        files: z.object({
          thumbnail: z.object({ sha256: z.string() }),
          card: z.object({ sha256: z.string() }),
          artwork: z.object({ sha256: z.string() }),
        }),
      }),
    ),
  })
  .parse(await readJson(manifestFile, 10_000_000));
const rows = new Map(manifest.rows.map((row) => [row.formId, row]));
const localById = new Map(local.catalog.forms.map((form) => [form.id, form]));

const publicCatalog = catalogSchema.parse(await readJson(publicPath));
assert.equal(publicCatalog.scope, "demo");
let mapped = 0;
for (const form of publicCatalog.forms) {
  const row = rows.get(form.id);
  if (!row) {
    delete form.portrait;
    continue;
  }
  const source = localById.get(form.id)?.portrait;
  assert.ok(source, "No local portrait for " + form.id);
  assert.equal(source.revision, row.revision, "Stale revision for " + form.id);
  assert.equal(
    row.files.thumbnail.sha256.slice(0, 16),
    row.revision,
    "Revision is not the thumbnail hash for " + form.id,
  );
  form.portrait = portraitSchema.parse({
    source: source.source,
    credit: source.credit,
    revision: row.revision,
    permission: form.portrait?.permission ?? publicationPermission,
    assetKey: form.id,
  });
  mapped++;
}
for (const id of rows.keys())
  assert.ok(
    publicCatalog.forms.some((form) => form.id === id),
    "Artwork for unknown form " + id,
  );
const next = versionCatalog(publicCatalog);
await atomicWrite(publicPath, JSON.stringify(next, null, 2) + "\n");
console.log(
  `${mapped} portraits mapped · ${next.forms.length - mapped} keep the crest fallback · catalog ${next.version}`,
);
