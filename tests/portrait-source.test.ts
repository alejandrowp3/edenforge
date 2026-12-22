import { artworkUrl } from "../src/features/catalog/artwork-url.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { portraitSource } from "../src/features/catalog/portrait.ts";
import type { Catalog, Form } from "../src/features/catalog/schema.ts";

test("artwork references use a configured provider and fail closed when disabled", () => {
  const form = {
    id: "sample",
    portrait: {
      source: "local file",
      credit: "test",
      permission: "approved test fixture",
      revision: "v1",
      assetKey: "sample",
    },
  } as Form;
  const catalog = { scope: "demo", version: "v1" } as Catalog;
  const oldBase = process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
  const oldDisabled = process.env.NEXT_PUBLIC_ARTWORK_DISABLED;
  try {
    delete process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
    delete process.env.NEXT_PUBLIC_ARTWORK_DISABLED;
    assert.equal(portraitSource(form, catalog), null);
    process.env.NEXT_PUBLIC_ARTWORK_BASE_URL =
      "https://assets.example.test/portraits";
    assert.equal(
      portraitSource(form, catalog),
      "https://assets.example.test/portraits/sample.webp?v=v1",
    );
    process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = "http://assets.example.test";
    assert.equal(portraitSource(form, catalog), null);
    process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = "https://assets.example.test";
    assert.equal(
      portraitSource(
        { ...form, portrait: { ...form.portrait!, disabled: true } },
        catalog,
      ),
      null,
    );
    process.env.NEXT_PUBLIC_ARTWORK_DISABLED = "true";
    assert.equal(portraitSource(form, catalog), null);
  } finally {
    if (oldBase === undefined) delete process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
    else process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = oldBase;
    if (oldDisabled === undefined)
      delete process.env.NEXT_PUBLIC_ARTWORK_DISABLED;
    else process.env.NEXT_PUBLIC_ARTWORK_DISABLED = oldDisabled;
  }
});
test("all artwork variants resolve from one provider-neutral asset key", () => {
  const form = {
    id: "sample",
    portrait: {
      source: "local file",
      credit: "test",
      permission: "synthetic",
      revision: "v1",
      assetKey: "sample",
    },
  } as Form;
  const catalog = { scope: "demo", version: "v1" } as Catalog;
  const before = process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
  try {
    process.env.NEXT_PUBLIC_ARTWORK_BASE_URL =
      "https://assets.example.test/portraits";
    for (const [variant, suffix] of [
      ["thumbnail", ""],
      ["card", ".card"],
      ["artwork", ".artwork"],
    ] as const) {
      assert.equal(
        portraitSource(form, catalog, variant),
        `https://assets.example.test/portraits/sample${suffix}.webp?v=v1`,
      );
      assert.equal(
        portraitSource(
          { ...form, portrait: { ...form.portrait!, assetKey: undefined } },
          catalog,
          variant,
        ),
        `/portraits/sample${suffix}.webp?v=v1`,
      );
      assert.equal(
        portraitSource(form, { ...catalog, scope: "local" }, variant),
        `/local-catalog/portraits/sample${suffix}.webp?v=v1`,
      );
    }
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
    else process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = before;
  }
});

test("artwork can ship with the site under a path of its own", () => {
  const before = process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
  try {
    process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = "/art/";
    assert.equal(artworkUrl("sample.webp?v=v1"), "/art/sample.webp?v=v1");
    process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = "/art";
    assert.equal(artworkUrl("sample.webp"), "/art/sample.webp");
    for (const bad of [
      "//other.example/",
      "/\\other.example/",
      "art/",
      "/art/?a",
    ]) {
      process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = bad;
      assert.equal(artworkUrl("sample.webp"), null, bad);
    }
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
    else process.env.NEXT_PUBLIC_ARTWORK_BASE_URL = before;
  }
});
