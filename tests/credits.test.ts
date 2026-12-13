import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  citedSources,
  communitySources,
  creditFacts,
  officialSources,
} from "../src/features/policy/credits.ts";

const json = (path: string) =>
  JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8"));

test("credit facts come from the published catalog and its manifest", () => {
  const catalog = json("public/data/characters.v1.json");
  const manifest = json("data/catalog-manifest.v1.json");
  const facts = creditFacts();
  assert.equal(facts.forms, catalog.forms.length);
  assert.equal(facts.gameVersion, manifest.reviewedThrough);
  assert.equal(facts.catalogReviewed, manifest.reviewDate);
  assert.ok(facts.latestCheck >= facts.catalogReviewed);
  assert.equal(facts.stellarOffered + facts.stellarUnknown, facts.forms);
  assert.ok(facts.stellarQuoted <= facts.stellarOffered);
});

test("every source the catalog records cite is credited on the page", () => {
  const credited = new Set(
    [...officialSources, ...communitySources].flatMap((source) => source.hosts),
  );
  const missing = new Set(
    citedSources()
      .map((address) => new URL(address).hostname)
      .filter((host) => !credited.has(host)),
  );
  assert.deepEqual([...missing], []);
});

test("community sites are never listed as official", () => {
  const official = officialSources.flatMap((source) => source.hosts);
  for (const source of communitySources)
    for (const host of source.hosts) assert.ok(!official.includes(host), host);
});
