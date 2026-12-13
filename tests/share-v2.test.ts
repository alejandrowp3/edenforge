import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { catalogSchema } from "../src/features/catalog/schema.ts";
import {
  collectionSchema,
  type Collection,
  type FormProgress,
} from "../src/features/collection/model.ts";
import {
  decodeShare,
  encodeShare,
  sharePrefix,
  snapshotOf,
} from "../src/features/collection/share.ts";
import {
  currentDictionary,
  shareDictionaries,
} from "../src/features/collection/share-dictionary.ts";
import {
  decodeBodyV2,
  decodeShareV2,
  encodeBodyV2,
  encodeShareV2,
  shareV2Prefix,
  v2Limits,
} from "../src/features/collection/share-v2.ts";

const dictionary = shareDictionaries[1];
const catalog = catalogSchema.parse(
  JSON.parse(await readFile("public/data/characters.v1.json", "utf8")),
);
const page = "https://edenforge.example/";
const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const base64url = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("base64url");
const link = (bytes: Iterable<number>) =>
  shareV2Prefix + base64url(Uint8Array.from(bytes));
const frame = (body: Iterable<number>, flags = 0, version = 1) =>
  link([2, version, flags, ...body]);
const damaged = /damaged/i;
const newer = /newer version/i;

// ---------------------------------------------------------------- dictionary

/** Frozen per revision. A changed hash means an entry moved, changed or vanished: never allowed. */
const frozen = [
  {
    version: 1,
    revision: 1,
    forms: 332,
    identities: 217,
    formsHash:
      "6300e2a4fbab342d5a1a02ef0f75a4af9d7976f9e5248f6fd384c56b7c27641c",
    identitiesHash:
      "89866db5dccc0c6b11bca2a090b8dc08660ccb66c81fe71e98281f1149392967",
  },
];

test("dictionary entries are frozen per revision and only ever appended", () => {
  for (const pin of frozen) {
    const d = shareDictionaries[pin.version];
    const revision = d.revisions.find((r) => r.revision === pin.revision)!;
    assert.deepEqual(
      [revision.forms, revision.identities],
      [pin.forms, pin.identities],
    );
    assert.equal(sha(d.forms.slice(0, pin.forms)), pin.formsHash);
    assert.equal(
      sha(d.identities.slice(0, pin.identities)),
      pin.identitiesHash,
    );
  }
  for (const d of Object.values(shareDictionaries)) {
    const last = d.revisions.at(-1)!;
    assert.deepEqual(
      [d.forms.length, d.identities.length],
      [last.forms, last.identities],
      "every appended entry is recorded in a revision",
    );
    for (let i = 1; i < d.revisions.length; i++) {
      assert.ok(d.revisions[i].forms >= d.revisions[i - 1].forms);
      assert.ok(d.revisions[i].identities >= d.revisions[i - 1].identities);
    }
    assert.equal(new Set(d.forms).size, d.forms.length);
    assert.equal(new Set(d.identities).size, d.identities.length);
    assert.ok(d.forms.length <= v2Limits.slots);
    assert.ok(d.identities.length <= v2Limits.slots);
  }
});

test("every catalog form and identity has a dictionary slot", () => {
  const d = shareDictionaries[currentDictionary];
  const forms = new Set(d.forms);
  const identities = new Set(d.identities);
  for (const form of catalog.forms) {
    assert.ok(forms.has(form.id), "append to the dictionary: " + form.id);
    assert.ok(identities.has(form.identityId), form.identityId);
  }
});

// ---------------------------------------------------------- fixed fixtures

const sample: Collection = {
  forms: {
    aldo: { owned: true, rarity: 5, stellar: true },
    "azure-retired-form": { owned: true, rarity: 4 },
    lovely: { owned: true, stellar: false },
    vares: { owned: false, rarity: 5 },
    zeviro: { owned: true },
  },
  points: { aldo: 0, lovely: 12, "azure-retired-form": 255 },
};
const fixtures = {
  v1: "https://edenforge.example/#collection=1.H4sIAAAAAAAACnWOSwrDMAxE76K1Ak1oNr6NiRUwqFaRHZck6O7FgdDSz0ozMDN6O1TSHCWB6xEmYaapHHaHWfSWm_AcpF15JArgii6EkAsxez2teo1lBTcagt8WpU6pRKXQtZmv9hm_GgJLJV7_P5g9ZzKEjWrUTxAzhLvEVN5IL6_NfviNM4yjmT0BOcQaU_4AAAA",
  v2raw:
    "https://edenforge.example/#collection=2.AgEAyQJiAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAKwaAEAAAAAAAAAAAAAAAQAMARJhenVyZS1yZXRpcmVkLWZvcm2gARJhenVyZS1yZXRpcmVkLWZvcm3_",
  v2zip:
    "https://edenforge.example/#collection=2.AgEBeJw7yZTE0MBAGBCjhoGBEUKtkWJwQBbkYRRKrCotStUtSi3JLEpN0U3LL8pdgE3wPwChfRNP",
};
const hash = (url: string) => url.slice(url.indexOf("#"));

test("historical v1 links still decode", async () => {
  const owned = Object.fromEntries(
    Object.entries(sample.forms).filter(([, p]) => p.owned),
  );
  assert.deepEqual(await decodeShare(hash(fixtures.v1)), {
    forms: owned,
    points: sample.points,
  });
  assert.ok((await encodeShare(sample, page)).includes(sharePrefix));
});

test("v2 fixtures decode, and the uncompressed form is canonical", async () => {
  assert.deepEqual(await decodeShare(hash(fixtures.v2raw)), sample);
  assert.deepEqual(await decodeShare(hash(fixtures.v2zip)), sample);
  assert.equal(
    await encodeShareV2(sample, page, { compress: false }),
    fixtures.v2raw,
  );
});

test("v1 and v2 dispatch by prefix; unknown versions are reported as unsupported", async () => {
  await assert.rejects(() => decodeShare("#collection=3.AAAA"), /unsupported/i);
  await assert.rejects(() => decodeShare("#collection=AAAA"), /unsupported/i);
  await assert.rejects(() => decodeShare(shareV2Prefix), /invalid|large/i);
});

// ---------------------------------------------------------- round trips

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomCollection(next: () => number): Collection {
  const pick = <T>(values: readonly T[]) =>
    values[Math.floor(next() * values.length)];
  const progress = (): FormProgress => {
    const p: FormProgress = { owned: next() < 0.8 };
    const stellar = pick([undefined, false, true]);
    const rarity = pick([undefined, 2, 3, 4, 5] as const);
    if (stellar !== undefined) p.stellar = stellar;
    if (rarity !== undefined) p.rarity = rarity;
    return p;
  };
  const density = next();
  const forms: Collection["forms"] = {};
  for (const id of dictionary.forms)
    if (next() < density) forms[id] = progress();
  const points: Collection["points"] = {};
  for (const id of dictionary.identities)
    if (next() < density) points[id] = pick([0, 1, 127, 255]);
  const escapes = Math.floor(next() * 3) === 0 ? Math.floor(next() * 65) : 0;
  for (let i = 0; i < escapes; i++) forms[`retired-${i}-x`] = progress();
  const escapedPoints = Math.floor(next() * 65 * (next() < 0.3 ? 1 : 0));
  for (let i = 0; i < escapedPoints; i++) points[`old-identity-${i}`] = i % 256;
  return collectionSchema.parse({ version: 1, collection: { forms, points } })
    .collection;
}

test("randomised valid collections round-trip exactly, compressed and not", async () => {
  const next = random(20261213);
  for (let i = 0; i < 250; i++) {
    const collection = randomCollection(next);
    assert.deepEqual(decodeBodyV2(encodeBodyV2(collection), 1), collection);
    for (const compress of [false, true]) {
      const url = await encodeShareV2(collection, page, { compress });
      assert.deepEqual(await decodeShare(hash(url)), collection);
    }
  }
});

test("every state survives: absent vs false Stellar, absent vs zero points, every rarity, unowned progress", () => {
  const states: Collection = { forms: {}, points: {} };
  const ids = dictionary.forms;
  let i = 0;
  for (const owned of [true, false])
    for (const stellar of [undefined, false, true])
      for (const rarity of [undefined, 2, 3, 4, 5] as const) {
        const p: FormProgress = { owned };
        if (stellar !== undefined) p.stellar = stellar;
        if (rarity !== undefined) p.rarity = rarity;
        states.forms[ids[i++]] = p;
      }
  states.points[dictionary.identities[0]] = 0;
  states.points[dictionary.identities[2]] = 255;
  const back = decodeBodyV2(encodeBodyV2(states), 1);
  assert.deepEqual(back, states);
  assert.ok(!Object.hasOwn(back.points, dictionary.identities[1]));
  assert.equal(Object.keys(back.forms).length, 30);
});

test("the empty collection and the largest dictionary collection round-trip", async () => {
  const empty = { forms: {}, points: {} };
  assert.deepEqual(
    await decodeShare(hash(await encodeShareV2(empty, page))),
    empty,
  );
  const full: Collection = { forms: {}, points: {} };
  for (const id of dictionary.forms)
    full.forms[id] = { owned: true, rarity: 5, stellar: true };
  for (const id of dictionary.identities) full.points[id] = 255;
  for (let i = 0; i < v2Limits.escapes; i++) {
    full.forms[`z-escaped-form-${i}`] = { owned: false, rarity: 2 };
    full.points[`z-escaped-identity-${i}`] = 0;
  }
  const url = await encodeShareV2(full, page);
  assert.ok(url.length - page.length <= v2Limits.fragment);
  assert.deepEqual(await decodeShare(hash(url)), full);
});

test("collections beyond the format limits are refused clearly, never truncated", async () => {
  const many: Collection = { forms: {}, points: {} };
  for (let i = 0; i <= v2Limits.escapes; i++)
    many.forms[`unknown-${i}`] = { owned: true };
  await assert.rejects(() => encodeShareV2(many, page), /too large.*Export/i);
});

// ---------------------------------------------------------- disclosure

test("v2 carries exactly the snapshot it is given: the share policy is unchanged", async () => {
  const collection: Collection = {
    forms: {
      aldo: { owned: true, rarity: 5, stellar: true },
      vares: { owned: false, stellar: true, rarity: 4 },
      lovely: { owned: true, stellar: false },
    },
    points: { aldo: 7, vares: 3, mira: 9 },
  };
  const identityOf = (id: string) =>
    catalog.forms.find((form) => form.id === id)?.identityId;
  for (const awakenings of [false, true])
    for (const options of [
      { rarity: true, points: true },
      { rarity: false, points: false },
    ]) {
      const snapshot = snapshotOf(collection, awakenings, identityOf, options);
      const v1 = await decodeShare(hash(await encodeShare(snapshot, page)));
      const v2 = await decodeShare(hash(await encodeShareV2(snapshot, page)));
      assert.deepEqual(v2, snapshot);
      assert.deepEqual(v2, v1);
      assert.ok(
        !Object.hasOwn(v2.forms, "vares"),
        "unowned progress stays private",
      );
      assert.ok(!Object.hasOwn(v2.points, "mira"));
    }
});

// ---------------------------------------------------------- rejection

/** A small valid body: slots 0..1 owned, identity slot 0 with 5 points, no escapes. */
const validBody = () => [
  ...encodeBodyV2({
    forms: {
      [dictionary.forms[0]]: { owned: true },
      [dictionary.forms[1]]: { owned: true, rarity: 3 },
    },
    points: { [dictionary.identities[0]]: 5 },
  }),
];

test("truncated, extended and reserved-bit frames are rejected", async () => {
  const body = validBody();
  assert.deepEqual(
    Object.keys((await decodeShareV2(frame(body))).forms).length,
    2,
  );
  for (let cut = 0; cut < body.length; cut++)
    await assert.rejects(
      () => decodeShareV2(frame(body.slice(0, cut))),
      damaged,
    );
  await assert.rejects(() => decodeShareV2(frame([...body, 0])), damaged);
  await assert.rejects(() => decodeShareV2(frame(body, 2)), damaged);
  await assert.rejects(() => decodeShareV2(frame(body, 0x80)), damaged);
  await assert.rejects(() => decodeShareV2(link([3, 1, 0, ...body])), damaged);
  await assert.rejects(() => decodeShareV2(link([2, 1])), damaged);
  await assert.rejects(() => decodeShareV2(frame(body, 0, 9)), newer);
});

test("invalid states, rarities, Stellar values and padding are rejected", async () => {
  // One form slot (2 bits state, 3 bits rarity, 2 bits Stellar), no identities, no escapes.
  const one = (stateBits: number, rarity: number, stellar: number, pad = 0) => [
    1,
    0,
    (stateBits << 6) | (rarity << 3) | (stellar << 1) | pad,
    0,
    0,
  ];
  assert.deepEqual(await decodeShareV2(frame(one(2, 5, 2))), {
    forms: { [dictionary.forms[0]]: { owned: true, rarity: 5, stellar: true } },
    points: {},
  });
  await assert.rejects(() => decodeShareV2(frame(one(3, 0, 0))), damaged);
  for (const rarity of [1, 6, 7])
    await assert.rejects(
      () => decodeShareV2(frame(one(2, rarity, 0))),
      damaged,
    );
  await assert.rejects(() => decodeShareV2(frame(one(2, 0, 3))), damaged);
  await assert.rejects(() => decodeShareV2(frame(one(2, 0, 0, 1))), damaged);
  // Non-minimal slot count: the last slot is absent.
  await assert.rejects(
    () => decodeShareV2(frame([2, 0, 0b10000000, 0, 0, 0])),
    damaged,
  );
  // Last identity slot without points.
  await assert.rejects(
    () => decodeShareV2(frame([0, 2, 0b10000000, 5, 0, 0])),
    damaged,
  );
});

test("noncanonical, overflowing and oversized integers are rejected", async () => {
  await assert.rejects(
    () => decodeShareV2(frame([0x80, 0x00, 0, 0, 0])),
    damaged,
  );
  await assert.rejects(
    () => decodeShareV2(frame([0x80, 0x80, 0x80, 0x01, 0, 0, 0])),
    damaged,
  );
  // More slots than the format allows, and more than this dictionary knows.
  await assert.rejects(
    () => decodeShareV2(frame([0x81, 0x20, 0, 0, 0])),
    damaged,
  );
  await assert.rejects(
    () => decodeShareV2(frame([0xcd, 0x02, 0, 0, 0])),
    newer,
  );
  await assert.rejects(() => decodeShareV2(frame([0, 0, 65])), damaged);
});

test("escaped IDs must be valid, unique, ordered and not duplicate dictionary slots", async () => {
  const escape = (...ids: string[]) => [
    0,
    0,
    ids.length,
    ...ids.flatMap((id) => [
      id.length,
      ...Buffer.from(id, "latin1"),
      0b10000000,
    ]),
    0,
  ];
  assert.deepEqual(
    Object.keys((await decodeShareV2(frame(escape("a-old", "b-old")))).forms),
    ["a-old", "b-old"],
  );
  await assert.rejects(
    () => decodeShareV2(frame(escape("b-old", "a-old"))),
    damaged,
  );
  await assert.rejects(
    () => decodeShareV2(frame(escape("a-old", "a-old"))),
    damaged,
  );
  await assert.rejects(() => decodeShareV2(frame(escape("Bad ID"))), damaged);
  await assert.rejects(
    () => decodeShareV2(frame(escape("x".repeat(81)))),
    damaged,
  );
  // Slot 0 absent, slot 1 owned: the link's slot range covers dictionary entry 0, so the encoder would have
  // used its slot, and an escape for it is rejected. The same body without that escape is valid.
  const id = dictionary.forms[0];
  assert.equal(
    Object.keys(
      (await decodeShareV2(frame([2, 0, 0b00100000, 0b00000000, 0, 0]))).forms,
    )[0],
    dictionary.forms[1],
  );
  await assert.rejects(
    () =>
      decodeShareV2(
        frame([
          2,
          0,
          0b00100000,
          0b00000000,
          1,
          id.length,
          ...Buffer.from(id),
          0b10000000,
          0,
        ]),
      ),
    damaged,
  );
  // An ID beyond the link's slot range was escaped by an older build: still readable.
  const later = dictionary.forms.at(-1)!;
  assert.deepEqual(await decodeShareV2(frame(escape(later))), {
    forms: { [later]: { owned: true } },
    points: {},
  });
  const tooMany = Array.from(
    { length: 65 },
    (_, i) => `e-${String(i).padStart(2, "0")}`,
  );
  await assert.rejects(() => decodeShareV2(frame(escape(...tooMany))), damaged);
});

test("oversized input, noncanonical base64url and decompression bombs are rejected", async () => {
  await assert.rejects(
    () => decodeShareV2(shareV2Prefix + "A".repeat(6000)),
    /invalid|large/i,
  );
  await assert.rejects(
    () => decodeShareV2(shareV2Prefix + "AgEA!"),
    /invalid|large/i,
  );
  const body = validBody();
  const canonical = frame(body);
  const last = canonical.at(-1)!;
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const sibling = alphabet[(alphabet.indexOf(last) ^ 1) % 64];
  if ((canonical.length - shareV2Prefix.length) % 4 !== 0)
    await assert.rejects(
      () => decodeShareV2(canonical.slice(0, -1) + sibling),
      damaged,
    );
  // 1 MiB of zeros deflates to about a kilobyte: within the frame cap, far beyond the body cap.
  const bomb = deflateSync(Buffer.alloc(1 << 20), { level: 9 });
  assert.ok(bomb.length < v2Limits.frame);
  await assert.rejects(() => decodeShareV2(frame(bomb, 1)), damaged);
  await assert.rejects(
    () => decodeShareV2(frame([...deflateSync(Buffer.from(body)), 1, 2, 3], 1)),
    damaged,
  );
  await assert.rejects(() => decodeShareV2(frame([1, 2, 3, 4], 1)), damaged);
  assert.deepEqual(
    await decodeShareV2(frame(deflateSync(Buffer.from(body)), 1)),
    decodeBodyV2(Uint8Array.from(body), 1),
  );
});

test("every decoded result passes the collection schema", async () => {
  const next = random(7);
  for (let i = 0; i < 40; i++) {
    const decoded = await decodeShare(
      hash(await encodeShareV2(randomCollection(next), page)),
    );
    collectionSchema.parse({ version: 1, collection: decoded });
  }
});
