import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { equipmentSchema } from "../src/features/catalog/equipment.ts";
import {
  buildEntries,
  grastaOre,
  withCatalogEdit,
  withGrastaOre,
  withTypedLines,
} from "../src/features/team-builder/build.ts";
import {
  byKind,
  describe,
  equippableBy,
  grastaKinds,
  searchSections,
  slotLocked,
  strongestFirst,
  type Entry,
} from "../src/features/team-builder/equipment-entries.ts";

const entry = (id: string, type?: string): Entry => ({
  id,
  name: id,
  detail: "",
  type,
});

test("the type filter keeps what the character equips and items with no stated type", () => {
  const list = [entry("a", "staff"), entry("b", "ax"), entry("c")];
  assert.deepEqual(
    equippableBy(list, "staff").map((e) => e.id),
    ["a", "c"],
  );
  assert.equal(equippableBy(list, undefined).length, 3);
});

test("buildEntries lists catalog references and typed names of one field together", () => {
  let build = withTypedLines(undefined, "badges", "SPD Badge");
  build = withCatalogEdit(build, "armor", {
    add: { domain: "armor", id: "x" },
    catalogVersion: "v1",
  });
  assert.deepEqual(
    buildEntries(build, "badges").map((e) =>
      e.kind === "user-defined" ? e.name : e.id,
    ),
    ["SPD Badge"],
  );
  assert.equal(buildEntries(build, "armor").length, 1);
  assert.equal(buildEntries(build, "grastas").length, 0);
});

test("clearing a typed name leaves the other entries of the field", () => {
  const build = withTypedLines(undefined, "ores", "Ruby\nSapphire");
  const left = withTypedLines(build, "ores", "Sapphire");
  assert.deepEqual(
    buildEntries(left, "ores").map((e) =>
      e.kind === "user-defined" ? e.name : e.id,
    ),
    ["Sapphire"],
  );
});

test("a slot is locked only when the recorded points fall short; unknown points leave it open", () => {
  assert.equal(slotLocked(0, undefined), false);
  assert.equal(slotLocked(0, 0), false);
  assert.equal(slotLocked(120, undefined), false);
  assert.equal(slotLocked(200, undefined), false);
  assert.equal(slotLocked(120, 0), true);
  assert.equal(slotLocked(120, 119), true);
  assert.equal(slotLocked(120, 120), false);
  assert.equal(slotLocked(200, 105), true);
  assert.equal(slotLocked(200, 200), false);
});

const catalog = equipmentSchema.parse(
  JSON.parse(readFileSync("public/data/equipment.v1.json", "utf8")),
);

test("weapons and armor go from the strongest down, staffs by magic attack, and items without numbers last", () => {
  const weapons = describe(catalog, "weapons");
  for (const type of ["staff", "katana"]) {
    const list = strongestFirst(equippableBy(weapons, type));
    assert.equal(list.length, weapons.filter((e) => e.type === type).length);
    const raw = new Map(catalog.weapons.map((w) => [w.id, w]));
    const main = list.map((e) =>
      type === "staff" ? raw.get(e.id)!.matk : raw.get(e.id)!.atk,
    );
    const known = main.filter((value) => value !== undefined);
    assert.ok(known.length > 100);
    assert.deepEqual(
      known,
      known.toSorted((a, b) => b - a),
    );
    assert.ok(main.slice(known.length).every((value) => value === undefined));
  }
  const armor = strongestFirst(describe(catalog, "armor"));
  assert.ok(armor[0]!.power![0] >= armor[1]!.power![0]);
  assert.equal(armor.at(-1)!.power, undefined);
});

test("a list by category keeps every entry, including one whose category is not known", () => {
  const all = describe(catalog, "grastas");
  const sections = byKind([...all, entry("unsorted")], grastaKinds);
  assert.deepEqual(
    sections.map((section) => section.label),
    ["Attack", "Life", "Support", "Valor Chant", "Special", "Others"],
  );
  assert.equal(
    sections.reduce((sum, section) => sum + section.entries.length, 0),
    all.length + 1,
  );
  assert.deepEqual(byKind([], grastaKinds), []);
});

test("a search reads names, stats and categories, and puts a match by name first", () => {
  const make = (id: string, category: string, detail: string): Entry => ({
    ...entry(id),
    category,
    detail,
  });
  const sections = byKind(
    [
      make("Bull's Eye", "attack", "attack · Tier 3 · PWR 10, SPD 10"),
      make("Curse of Life", "life", "life · Tier 3 · HP 300, SPD 10"),
      make("Banquet", "life", "life · Tier 3 · HP 300, MP 50"),
      make("SPD Up", "support", "support · Tier 1 · LCK 10"),
    ],
    grastaKinds,
  );
  const ids = (query: string) =>
    searchSections(sections, query).map((section) => [
      section.value,
      ...section.entries.map((e) => e.id),
    ]);
  assert.deepEqual(ids("  "), ids(""));
  assert.equal(ids("").length, 3);
  assert.deepEqual(ids("spd"), [
    ["support", "SPD Up"],
    ["attack", "Bull's Eye"],
    ["life", "Curse of Life"],
  ]);
  assert.deepEqual(ids("LIFE hp"), [["life", "Curse of Life", "Banquet"]]);
  assert.deepEqual(ids("hp curse"), [["life", "Curse of Life"]]);
  assert.deepEqual(ids("nothing"), []);
});

test("Grastas that only differ in being awakened read apart", () => {
  const seen = new Set<string>();
  for (const { name, detail } of describe(catalog, "grastas")) {
    assert.ok(!seen.has(name + detail), name);
    seen.add(name + detail);
  }
});

test("a replacement takes the slot of the old entry in one edit, without its ore", () => {
  const pick = (id: string) => ({
    add: { domain: "grastas" as const, id },
    catalogVersion: "v1",
  });
  let build = withTypedLines(undefined, "grastas", "First\nLast");
  build = withCatalogEdit(build, "grastas", {
    ...pick("middle"),
    instead: { kind: "user-defined", name: "First" },
  });
  build = withGrastaOre(build, 0, { typed: "Ruby" });
  const names = () =>
    buildEntries(build, "grastas").map((e) =>
      e.kind === "catalog" ? e.id : e.name,
    );
  assert.deepEqual(names(), ["middle", "Last"]);
  const middle = { kind: "catalog", domain: "grastas", id: "middle" } as const;
  // Choosing what is already there keeps it as it is.
  build = withCatalogEdit(build, "grastas", {
    ...pick("middle"),
    instead: middle,
  });
  assert.ok(grastaOre(build, 0));
  build = withCatalogEdit(build, "grastas", {
    typed: " Mine ",
    instead: middle,
  });
  assert.deepEqual(names(), ["Mine", "Last"]);
  assert.equal(grastaOre(build, 0), undefined);
  assert.equal(build.catalogVersion, undefined);
  assert.throws(
    () => withCatalogEdit(build, "grastas", { typed: "x", instead: middle }),
    /no longer in this build/,
  );
});
