import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { catalogSchema, stableId } from "../src/features/catalog/schema.ts";
import {
  checkPinnedStellarLines,
  publicPath,
  readJson,
  versionCatalog,
} from "./catalog-lib.ts";

const sources = z.array(z.url({ protocol: /^https?$/ })).min(1);
const evidence = z.strictObject({ id: stableId, sources });
// Hosts of official Global announcements: in-game notices, the official site, Steam and the publisher's press releases.
const officialHosts = new Set([
  "news-ap.another-eden.games",
  "en.another-eden.jp",
  "store.steampowered.com",
  "steamcommunity.com",
  "steamstore-a.akamaihd.net",
  "www.gamespress.com",
]);
const excerpt = z.strictObject({
  source: z.url({ protocol: /^https$/ }),
  published: z.iso.date().optional(),
  text: z.string().trim().min(1).max(200),
});
const correction = z.union([
  evidence,
  evidence.extend({
    field: z.enum(["stellar", "name"]),
    value: z.union([z.literal(true), z.string().trim().min(1)]),
    checked: z.iso.date(),
    excerpts: z.array(excerpt).min(1),
    note: z.string().min(1),
  }),
]);
const unresolved = evidence.extend({
  reason: z.string().min(1),
  field: z.enum(["form", "stellar"]),
});
const manifest = z
  .strictObject({
    schemaVersion: z.literal(1),
    reviewedThrough: z.string().regex(/^\d+\.\d+\.\d+$/),
    reviewDate: z.iso.date(),
    baseline: z.string().regex(/^[a-f0-9]{40}$/),
    characters: z.strictObject({
      digest: z.string().regex(/^sha256-[a-f0-9]{16}$/),
      additions: z.array(evidence),
      corrections: z.array(correction),
      unresolved: z.array(unresolved),
    }),
    sidekicks: z.strictObject({
      digest: z.string().regex(/^sha256-[a-f0-9]{64}$/),
      additions: z.array(stableId),
      unresolved: z.string().min(1),
    }),
  })
  .parse(await readJson("data/catalog-manifest.v1.json"));

const sidekickFile: unknown = JSON.parse(
  await readFile("data/sidekicks.candidates.v1.json", "utf8"),
);
const { sidekicks } = z
  .strictObject({
    schemaVersion: z.literal(1),
    sidekicks: z
      .array(
        z.strictObject({
          id: stableId,
          name: z.string().trim().min(1),
          style: z.literal("Another Style").optional(),
          identityId: stableId.optional(),
          availability: z.enum(["released", "historical"]),
          recruitability: z.enum(["unknown", "available", "ended"]),
          sources,
          ownerObservation: z.literal("batch-1").optional(),
          replacedBy: z.array(stableId).min(1).optional(),
        }),
      )
      .min(1),
  })
  .parse(sidekickFile);

assert.equal(
  manifest.sidekicks.digest,
  "sha256-" +
    createHash("sha256").update(JSON.stringify(sidekickFile)).digest("hex"),
);
const sidekickById = new Map(sidekicks.map((form) => [form.id, form]));
assert.equal(sidekickById.size, sidekicks.length, "Duplicate Sidekick ID");
const names = new Set<string>();
for (const form of sidekicks) {
  const nameAndStyle = JSON.stringify([form.name.toLowerCase(), form.style]);
  assert.ok(
    !names.has(nameAndStyle),
    `Duplicate Sidekick name and style: ${form.id}`,
  );
  names.add(nameAndStyle);
  if (form.identityId) {
    assert.equal(
      sidekickById.get(form.identityId)?.identityId,
      form.identityId,
    );
  }
  for (const id of form.replacedBy ?? [])
    assert.ok(sidekickById.has(id), `replacedBy ${id} is not a Sidekick`);
  if (form.availability === "historical")
    assert.notEqual(form.recruitability, "available");
}
for (const id of manifest.sidekicks.additions)
  assert.ok(sidekickById.has(id), id);
assert.equal(
  new Set(manifest.sidekicks.additions).size,
  manifest.sidekicks.additions.length,
);

const previous = catalogSchema.parse(
  JSON.parse(
    execFileSync("git", ["show", `${manifest.baseline}:${publicPath}`], {
      encoding: "utf8",
      maxBuffer: 5_000_000,
    }),
  ),
);
const catalog = catalogSchema.parse(await readJson(publicPath));
assert.equal(catalog.scope, "demo");
assert.equal(catalog.version, versionCatalog(catalog).version);
assert.equal(manifest.characters.digest, catalog.version);

const oldById = new Map(previous.forms.map((form) => [form.id, form]));
const byId = new Map(catalog.forms.map((form) => [form.id, form]));
const actualCorrections: string[] = [];
for (const old of previous.forms) {
  const current = byId.get(old.id);
  assert.ok(current, `Removed character form ${old.id}`);
  assert.equal(current.identityId, old.identityId, old.id);
  assert.equal(current.sourceId, old.sourceId, old.id);
  if (old.stellar === undefined) {
    assert.notEqual(
      current.stellar,
      false,
      `Unknown Stellar eligibility became false: ${old.id}`,
    );
  }
  // Artwork mappings are recorded in the publication decision, not as catalog corrections.
  const { portrait: _before, ...before } = old;
  const { portrait: _after, ...after } = current;
  if (JSON.stringify(before) !== JSON.stringify(after))
    actualCorrections.push(old.id);
}
assert.deepEqual(
  actualCorrections.sort(),
  [...new Set(manifest.characters.corrections.map(({ id }) => id))].sort(),
);
// A changed Stellar eligibility or display name needs field evidence quoted from an official Global source.
const fieldEvidence = new Map<string, z.infer<typeof correction>>();
for (const entry of manifest.characters.corrections) {
  if (!("field" in entry)) continue;
  const key = entry.field + ":" + entry.id;
  assert.ok(!fieldEvidence.has(key), "Duplicate field evidence: " + key);
  fieldEvidence.set(key, entry);
  for (const { source } of entry.excerpts) {
    assert.ok(
      entry.sources.includes(source),
      "Excerpt source not listed: " + key,
    );
    assert.ok(
      officialHosts.has(new URL(source).hostname),
      "Excerpt is not from an official Global source: " + key,
    );
  }
  if (entry.field === "stellar")
    assert.ok(
      entry.excerpts.some(
        ({ source, text }) =>
          text.startsWith("Stellar Awakening Characters:") &&
          new URL(source).hostname === "news-ap.another-eden.games",
      ),
      "Stellar evidence must quote the official notice's Stellar Awakening line: " +
        key,
    );
  const form = byId.get(entry.id);
  assert.ok(form, "Field evidence for a missing form: " + key);
  if (entry.field === "stellar") assert.equal(form.stellar, entry.value, key);
  else assert.equal(form.name, entry.value, key);
}
checkPinnedStellarLines(manifest.characters.corrections);
for (const old of previous.forms) {
  const current = byId.get(old.id)!;
  if (current.stellar === true && old.stellar !== true)
    assert.ok(
      fieldEvidence.has("stellar:" + old.id),
      "Stellar eligibility added without official evidence: " + old.id,
    );
  if (current.name !== old.name)
    assert.ok(
      fieldEvidence.has("name:" + old.id),
      "Display name changed without official evidence: " + old.id,
    );
}
const additions = catalog.forms.filter(({ id }) => !oldById.has(id));
assert.deepEqual(
  additions.map(({ id }) => id).sort(),
  manifest.characters.additions.map(({ id }) => id).sort(),
);
for (const form of catalog.forms) {
  if (!form.portrait) continue;
  assert.equal(
    form.portrait.assetKey,
    form.id,
    "Asset key differs from form ID",
  );
  assert.ok(
    form.portrait.permission.startsWith("Owner-authorized publication"),
    "Published artwork lacks the recorded publication decision: " + form.id,
  );
  assert.ok(
    form.portrait.credit.includes("original rights holder unverified"),
    "Published artwork must not claim third-party rights: " + form.id,
  );
}
for (const { id, field } of manifest.characters.unresolved) {
  if (field === "form") {
    assert.ok(!byId.has(id), `Unresolved form included: ${id}`);
  } else {
    assert.ok(
      byId.has(id),
      `Missing form with unresolved Stellar eligibility: ${id}`,
    );
    assert.equal(byId.get(id)?.stellar, undefined, id);
  }
}
for (const form of additions) {
  assert.ok(
    form.elements.length,
    `New form lacks verified elements: ${form.id}`,
  );
  assert.notEqual(
    form.stellar,
    false,
    `New form has unsupported negative Stellar eligibility: ${form.id}`,
  );
}
console.log(
  `${byId.size} character forms · ${new Set(catalog.forms.map((form) => form.identityId)).size} identities · ${sidekicks.length} Sidekick candidates`,
);
