import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyCollection } from "../src/features/collection/model.ts";
import {
  cleanShareName,
  createShareLink,
  decodeShare,
  encodeShare,
  maxShareName,
  parseShareMeta,
} from "../src/features/collection/share.ts";

const snapshot = {
  ...emptyCollection,
  forms: {
    "another-eden-form-1": { owned: true as const, rarity: 5 as const },
  },
};

test("a link carries the sharer's name and date outside the snapshot", async () => {
  const link = await encodeShare(snapshot, "https://example.com/", {
    name: "  Alex   ",
    date: "2026-12-18",
  });
  const hash = new URL(link).hash;
  assert.deepEqual(parseShareMeta(hash), { name: "Alex", date: "2026-12-18" });
  assert.deepEqual(await decodeShare(hash), snapshot);
});

test("links without a name or date, and old links, read exactly as before", async () => {
  const plain = await encodeShare(snapshot, "https://example.com/");
  assert.equal(parseShareMeta(new URL(plain).hash), undefined);
  assert.deepEqual(await decodeShare(new URL(plain).hash), snapshot);
});

test("a link leaves out the labels that brought the sharer here", async () => {
  const page = "https://example.com/?utm_source=facebook&fbclid=click#roster";
  for (const link of [
    await encodeShare(snapshot, page),
    await createShareLink(snapshot, page),
  ]) {
    assert.equal(new URL(link).search, "");
    assert.deepEqual(await decodeShare(new URL(link).hash), snapshot);
  }
});

test("a date alone is kept and an empty name is dropped", async () => {
  const link = await encodeShare(snapshot, "https://example.com/", {
    name: "   ",
    date: "2026-01-05",
  });
  assert.deepEqual(parseShareMeta(new URL(link).hash), { date: "2026-01-05" });
});

test("a damaged or hostile suffix never breaks the collection and shows nothing", async () => {
  const link = await encodeShare(snapshot, "https://example.com/");
  const hash = new URL(link).hash;
  for (const suffix of [
    "!!!",
    "AAAA",
    btoa(JSON.stringify({ n: 5, d: "yesterday" })),
    btoa(JSON.stringify({ n: "<b></b>", d: "2026-13-45" })),
  ]) {
    const meta = parseShareMeta(hash + "." + suffix);
    assert.ok(meta === undefined || !/[<>]/.test(meta.name ?? ""));
    assert.equal(meta?.date, undefined);
    assert.deepEqual(await decodeShare(hash + "." + suffix), snapshot);
  }
});

test("names are cleaned and limited", () => {
  assert.equal(cleanShareName("a\u0000b\n<i>c"), "a b ic");
  assert.equal(cleanShareName("x".repeat(100)).length, maxShareName);
});

test("compact version 2 links carry the name and date the same way", async () => {
  const { encodeShareV2 } =
    await import("../src/features/collection/share-v2.ts");
  const link = await encodeShareV2(snapshot, "https://example.com/", {
    meta: { name: "Alex", date: "2026-12-18" },
  });
  const hash = new URL(link).hash;
  assert.ok(hash.startsWith("#collection=2."));
  assert.deepEqual(parseShareMeta(hash), { name: "Alex", date: "2026-12-18" });
  assert.deepEqual(await decodeShare(hash), snapshot);
});

test("the Share action makes a compact link that opens to the same collection", async () => {
  const link = await createShareLink(snapshot, "https://example.com/", {
    name: "Alex",
    date: "2026-12-18",
  });
  const hash = new URL(link).hash;
  assert.ok(hash.startsWith("#collection=2."));
  assert.ok(
    link.length <
      (await encodeShare(snapshot, "https://example.com/")).length + 40,
  );
  assert.deepEqual(await decodeShare(hash), snapshot);
  assert.deepEqual(parseShareMeta(hash), { name: "Alex", date: "2026-12-18" });
});

test("a collection the compact form cannot hold still gets a working link", async () => {
  const odd = {
    ...snapshot,
    forms: {
      ...snapshot.forms,
      "not-in-the-dictionary-yet": { owned: true as const },
    },
  };
  const hash = new URL(await createShareLink(odd, "https://example.com/")).hash;
  assert.deepEqual(await decodeShare(hash), odd);
});
