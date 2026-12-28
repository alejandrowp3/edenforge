import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { equipmentSchema } from "../src/features/catalog/equipment.ts";
import {
  buildEntries,
  grastaOre,
  withCatalogEdit,
  withGrastaOre,
  type Build,
} from "../src/features/team-builder/build.ts";
import {
  badgeKinds,
  byKind,
  describe,
  equippableBy,
  grastaKinds,
  missingFrom,
  searchSections,
  slotLocked,
  strongestFirst,
  oresFirst,
  regularGrastas,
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
  let build = withCatalogEdit(undefined, "badges", { typed: "SPD Badge" });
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

test("typed names and catalog items keep their order when one comes or goes", () => {
  const typed = (name: string) => ({ kind: "user-defined", name }) as const;
  let build: Build = {
    catalogVersion: "v1",
    armor: [
      { ...typed("First"), note: "keep me" },
      { kind: "catalog", domain: "armor", id: "x" },
      typed("Second"),
    ],
  };
  build = withCatalogEdit(build, "armor", { typed: " Third " });
  build = withCatalogEdit(build, "armor", { remove: typed("Second") });
  assert.deepEqual(build.armor, [
    { ...typed("First"), note: "keep me" },
    { kind: "catalog", domain: "armor", id: "x" },
    typed("Third"),
  ]);
  // A name that is already there changes nothing.
  assert.deepEqual(withCatalogEdit(build, "armor", { typed: "First" }), build);
});

test("a slot opens only with the recorded points it needs; unknown points leave it locked", () => {
  assert.equal(slotLocked(0, undefined), false);
  assert.equal(slotLocked(0, 0), false);
  assert.equal(slotLocked(120, undefined), true);
  assert.equal(slotLocked(200, undefined), true);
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

test("the whole name of an item puts that item first, whatever else contains it", () => {
  const flat = (entries: Entry[]) => [{ value: "", label: "", entries }];
  const lists = [
    flat(strongestFirst(describe(catalog, "weapons"))),
    flat(strongestFirst(describe(catalog, "armor"))),
    flat(oresFirst(describe(catalog, "ores"))),
    byKind(regularGrastas(describe(catalog, "grastas")), grastaKinds),
    byKind(describe(catalog, "badges"), badgeKinds),
  ];
  for (const sections of lists)
    for (const { name } of sections.flatMap((section) => section.entries))
      assert.equal(searchSections(sections, name)[0]?.entries[0]?.name, name);
});

test("a search for one stat puts the item that gives just that first, then the ones that say it in one piece", () => {
  const found = (query: string) =>
    searchSections(byKind(describe(catalog, "badges"), badgeKinds), query);
  for (const query of ["pwr + 30", "PWR +30", "pwr+30"]) {
    const [stats] = found(query);
    assert.equal(stats?.entries[0]?.id, "pwr-pwr-plus-30", query);
  }
  assert.equal(found("spd +35")[0]?.entries[0]?.detail, "SPD +35");
  const details = found("pwr + 30").flatMap((section) =>
    section.entries.map((e) => e.detail),
  );
  // "PWR +25 … HP +300" has the words, scattered: after every "PWR +30" of its section.
  const scattered = details.findIndex((detail) => detail.startsWith("PWR +25"));
  assert.ok(scattered > details.indexOf("PWR +30, SPD +30"));
});

test("a search needs no accents, capitals or typographic apostrophes", () => {
  const find = (domain: "weapons" | "grastas", query: string) =>
    searchSections(
      [{ value: "", label: "", entries: describe(catalog, domain) }],
      query,
    )[0]?.entries[0]?.name;
  assert.equal(find("weapons", "otohime's trident"), "Otohime’s Trident");
  assert.equal(find("grastas", "DICE PROOF"), "Dicé Proof");
});

test("a search that names an item the list hides says which one, so Enter takes nothing else", () => {
  const all = ["PWR", "PWR/SPD", "Banquet"].map((name) => entry(name));
  const shown = (query: string, hidden: string) =>
    searchSections(
      [
        {
          value: "",
          label: "",
          entries: all.filter((item) => item.name !== hidden),
        },
      ],
      query,
    );
  const missing = (query: string, hidden: string) =>
    missingFrom(shown(query, hidden), all, query)?.name;
  // The exact name, although a longer one is in the list.
  assert.equal(missing("pwr", "PWR"), "PWR");
  // Any match when the list has none.
  assert.equal(missing("banq", "Banquet"), "Banquet");
  assert.equal(missing("pwr", "Banquet"), undefined);
  assert.equal(missing("pw", "PWR"), undefined);
  assert.equal(missing("nothing", "PWR"), undefined);
  assert.equal(missing(" ", "PWR"), undefined);
});

test("a search for a value that is already in the build says so, and words alone do not count as a value", () => {
  const all = describe(catalog, "badges");
  const left = all.filter((item) => item.id !== "pwr-pwr-plus-30");
  const query = "pwr + 30";
  const shown = searchSections(byKind(left, badgeKinds), query);
  assert.ok(shown.length > 0);
  assert.equal(missingFrom(shown, all, query)?.id, "pwr-pwr-plus-30");
  // The plus sign can be left out.
  for (const [text, id] of [
    ["pwr 30", "pwr-pwr-plus-30"],
    ["PWR30", "pwr-pwr-plus-30"],
  ])
    assert.equal(
      searchSections(byKind(all, badgeKinds), text!)[0]!.entries[0]!.id,
      id,
    );
  // An item without numbers has only its type as its detail: it does not go before the strongest one.
  const armor = describe(catalog, "armor").filter(
    (item) => item.type === "necklace",
  );
  const [first] = searchSections(byKind(armor, []), "necklace");
  assert.match(first!.entries[0]!.detail, /DEF \d+/);
  // "int" is not in "while in the": no spaces are closed for words.
  const ores = searchSections(byKind(describe(catalog, "ores"), []), "int");
  for (const { name, detail } of ores.flatMap((section) => section.entries))
    assert.match(`${name} ${detail}`, /int/i);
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
  let build = withCatalogEdit(undefined, "grastas", { typed: "First" });
  build = withCatalogEdit(build, "grastas", { typed: "Last" });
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
