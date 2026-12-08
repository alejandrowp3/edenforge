import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { portraitSource } from "../src/features/catalog/portrait.ts";
import { catalogSchema } from "../src/features/catalog/schema.ts";

const fallbacks = [
  "asellus",
  "darunis",
  "erina",
  "gustave",
  "mazrika-as",
  "polka",
  "rasz",
];

test("published artwork maps 325 forms, records the owner decision and keeps the seven crest fallbacks", async () => {
  const catalog = catalogSchema.parse(
    JSON.parse(await readFile("public/data/characters.v1.json", "utf8")),
  );
  assert.deepEqual(
    catalog.forms
      .filter((form) => !form.portrait)
      .map((form) => form.id)
      .sort(),
    fallbacks,
  );
  assert.equal(catalog.forms.filter((form) => form.portrait).length, 325);
  for (const { id, portrait } of catalog.forms) {
    if (!portrait) continue;
    assert.equal(portrait.assetKey, id);
    assert.match(portrait.permission, /^Owner-authorized publication/);
    assert.match(portrait.credit, /original rights holder unverified/);
  }
  const previous = process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
  const disabled = process.env.NEXT_PUBLIC_ARTWORK_DISABLED;
  try {
    delete process.env.NEXT_PUBLIC_ARTWORK_DISABLED;
    process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = "https://assets.example.test";
    const aisha = catalog.forms.find((form) => form.id === "aisha")!;
    assert.equal(
      portraitSource(aisha, catalog, "card"),
      `https://assets.example.test/aisha.card.webp?v=${aisha.portrait!.revision}`,
    );
    process.env.NEXT_PUBLIC_ARTWORK_DISABLED = "true";
    assert.equal(portraitSource(aisha, catalog), null);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
    else process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = previous;
    if (disabled === undefined) delete process.env.NEXT_PUBLIC_ARTWORK_DISABLED;
    else process.env.NEXT_PUBLIC_ARTWORK_DISABLED = disabled;
  }
});
