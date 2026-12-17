import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import {
  danglingReferences,
  equipmentSchema,
} from "../src/features/catalog/equipment.ts";

const json = (path: string) =>
  JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8"));

// Synthetic records: invented IDs and values that stand for no real item.
const evidence = (kind: "client" | "official" | "community" = "client") => ({
  kind,
  observedOn: "2026-12-16",
  gameVersion: "3.18.0",
  ...(kind === "client"
    ? { note: "Invented test observation" }
    : { url: "https://example.com/source" }),
});
const file = (patch: object = {}) => ({
  schemaVersion: 1,
  version: "test",
  scope: "pilot",
  reviewedThrough: "3.18.0",
  reviewDate: "2026-12-16",
  grastas: [],
  ores: [],
  weapons: [],
  armor: [],
  badges: [],
  ...patch,
});
const grasta = (patch: object = {}) => ({
  id: "test-grasta-1",
  name: "Test Grasta",
  verification: "verified",
  evidence: [evidence()],
  ...patch,
});

test("the pilot file is valid and starts empty", () => {
  const pilot = equipmentSchema.parse(json("data/equipment.pilot.v1.json"));
  assert.equal(pilot.scope, "pilot");
  for (const domain of [
    "grastas",
    "ores",
    "weapons",
    "armor",
    "badges",
  ] as const)
    assert.ok(Array.isArray(pilot[domain]));
});

test("a record needs evidence", () => {
  const result = equipmentSchema.safeParse(
    file({ grastas: [grasta({ evidence: [] })] }),
  );
  assert.equal(result.success, false);
});

test("a community page or an official page needs a URL, a client observation does not", () => {
  const noUrl = { kind: "community", observedOn: "2026-12-16" };
  assert.equal(
    equipmentSchema.safeParse(
      file({
        grastas: [grasta({ verification: "reported", evidence: [noUrl] })],
      }),
    ).success,
    false,
  );
  assert.equal(
    equipmentSchema.safeParse(file({ grastas: [grasta()] })).success,
    true,
  );
});

test("verified cannot rest on community evidence alone", () => {
  const result = equipmentSchema.safeParse(
    file({ grastas: [grasta({ evidence: [evidence("community")] })] }),
  );
  assert.equal(result.success, false);
  assert.equal(
    equipmentSchema.safeParse(
      file({
        grastas: [
          grasta({
            verification: "reported",
            evidence: [evidence("community")],
          }),
        ],
      }),
    ).success,
    true,
  );
});

test("duplicate IDs in one domain are rejected, the same ID in two domains is fine", () => {
  assert.equal(
    equipmentSchema.safeParse(file({ grastas: [grasta(), grasta()] })).success,
    false,
  );
  assert.equal(
    equipmentSchema.safeParse(
      file({
        grastas: [grasta()],
        ores: [{ ...grasta(), id: "test-grasta-1" }],
      }),
    ).success,
    true,
  );
});

test("unknown fields and invented values are rejected", () => {
  assert.equal(
    equipmentSchema.safeParse(file({ grastas: [grasta({ surprise: 1 })] }))
      .success,
    false,
  );
  assert.equal(
    equipmentSchema.safeParse(
      file({ grastas: [grasta({ category: "Not A Slug" })] }),
    ).success,
    false,
  );
  assert.equal(
    equipmentSchema.safeParse(file({ grastas: [grasta({ tier: 0 })] })).success,
    false,
  );
});

test("an omitted restriction list is unknown and an empty one is accepted as a claim", () => {
  const omitted = equipmentSchema.parse(file({ grastas: [grasta()] }));
  assert.equal(omitted.grastas[0].restrictions, undefined);
  const claimed = equipmentSchema.parse(
    file({ grastas: [grasta({ restrictions: { weapons: [] } })] }),
  );
  assert.deepEqual(claimed.grastas[0].restrictions?.weapons, []);
});

test("a manifest weapon and a Grasta reference character forms that must exist", () => {
  const catalog = json("public/data/characters.v1.json");
  const formIds = new Set<string>(
    catalog.forms.map((form: { id: string }) => form.id),
  );
  const realId = catalog.forms[0].id as string;
  const parsed = equipmentSchema.parse(
    file({
      weapons: [
        {
          id: "test-weapon-1",
          name: "Test Weapon",
          verification: "verified",
          evidence: [evidence()],
          formId: realId,
          manifest: "true-manifest",
        },
        {
          id: "test-weapon-2",
          name: "Test Weapon Two",
          verification: "verified",
          evidence: [evidence()],
          formId: "no-such-form",
        },
      ],
      grastas: [grasta({ restrictions: { forms: ["also-missing"] } })],
    }),
  );
  assert.deepEqual(danglingReferences(parsed, formIds), [
    "weapons/test-weapon-2: unknown form no-such-form",
    "grastas/test-grasta-1: unknown form also-missing",
  ]);
});

test("a category or tier we did not anticipate is accepted, not coerced", () => {
  assert.equal(
    equipmentSchema.safeParse(
      file({ grastas: [grasta({ category: "future-kind", tier: 4 })] }),
    ).success,
    true,
  );
});

test("client evidence needs a note and a game version", () => {
  const bare = {
    kind: "client",
    observedOn: "2026-12-16",
    gameVersion: "3.18.0",
  };
  const noVersion = {
    kind: "client",
    observedOn: "2026-12-16",
    note: "Invented",
  };
  for (const entry of [bare, noVersion])
    assert.equal(
      equipmentSchema.safeParse(
        file({ grastas: [grasta({ evidence: [entry] })] }),
      ).success,
      false,
    );
});

test("a Manifest weapon needs its form, and released:false cannot carry releasedIn", () => {
  const weapon = {
    id: "test-weapon-1",
    name: "Test Weapon",
    verification: "verified",
    evidence: [evidence()],
    manifest: "manifest",
  };
  assert.equal(
    equipmentSchema.safeParse(file({ weapons: [weapon] })).success,
    false,
  );
  assert.equal(
    equipmentSchema.safeParse(
      file({ grastas: [grasta({ released: false, releasedIn: "3.0.0" })] }),
    ).success,
    false,
  );
});

test("the pilot file stays empty and nothing in src imports it", () => {
  const pilot = json("data/equipment.pilot.v1.json");
  for (const domain of ["grastas", "ores", "weapons", "armor", "badges"])
    assert.deepEqual(pilot[domain], [], domain);
  const walk = (dir: string): string[] =>
    readdirSync(new URL("../" + dir, import.meta.url), {
      withFileTypes: true,
    }).flatMap((entry) =>
      entry.isDirectory()
        ? walk(dir + "/" + entry.name)
        : [dir + "/" + entry.name],
    );
  for (const path of walk("src").filter((name) => /\.(ts|tsx)$/.test(name)))
    assert.ok(
      !readFileSync(new URL("../" + path, import.meta.url), "utf8").includes(
        "equipment.pilot",
      ),
      path,
    );
});
