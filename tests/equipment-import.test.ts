import assert from "node:assert/strict";
import { test } from "node:test";
import { equipmentSchema } from "../src/features/catalog/equipment.ts";
import { importOres } from "../scripts/equipment-import-ores.ts";
import { formResolver } from "../scripts/equipment-import-forms.ts";
import {
  importGrastas,
  parseExport,
  plain,
  reportText,
  rowsOf,
} from "../scripts/equipment-import-lib.ts";

// Synthetic rows shaped like the table's columns. The names and numbers are invented.
const row = (patch: Record<string, unknown> = {}) => ({
  _pageName: "Test Page",
  Image: "x.png",
  Name: "Test Power",
  Stat1: "AAA",
  Value1: "10",
  Stat2: "BBB",
  Value2: "5",
  Effect: "Prose that must not be copied",
  Upgrade: "More prose",
  Type: "Attack",
  Obtain: "Some prose",
  Tier: "3",
  Connection: "",
  Awakened: "No",
  Personality: "Some-Style",
  Shareable: "Yes",
  Unreleased: "No",
  ...patch,
});
const options = { observedOn: "2026-12-17" };

test("a row becomes a reported record with facts only", () => {
  const { records, skipped, unmapped } = importGrastas([row()], options);
  assert.equal(skipped.length, 0);
  assert.deepEqual(records[0], {
    id: "test-power",
    name: "Test Power",
    verification: "reported",
    evidence: [
      {
        kind: "community",
        url: "https://anothereden.wiki/w/Test_Page",
        observedOn: "2026-12-17",
      },
    ],
    category: "attack",
    tier: 3,
    stats: [
      { stat: "AAA", value: 10 },
      { stat: "BBB", value: 5 },
    ],
    shared: true,
    awakened: false,
    released: true,
  });
  assert.deepEqual(unmapped, [
    "Effect",
    "Image",
    "Obtain",
    "Personality",
    "Upgrade",
  ]);
  assert.ok(!JSON.stringify(records).includes("prose"));
});

test("empty columns stay unknown instead of becoming false or zero", () => {
  const { records } = importGrastas(
    [
      row({
        Tier: "",
        Shareable: "",
        Awakened: "",
        Unreleased: "",
        Stat2: "",
        Value2: "",
      }),
    ],
    options,
  );
  const record = records[0];
  assert.equal("tier" in record, false);
  assert.equal("shared" in record, false);
  assert.equal("awakened" in record, false);
  assert.equal("released" in record, false);
  assert.equal(record.stats?.length, 1);
});

test("unreleased flips to released, and wikitext is cleaned", () => {
  const { records } = importGrastas(
    [row({ Unreleased: "Yes", Name: "[[Link|Shown Name]]<br>'''Two'''" })],
    options,
  );
  assert.equal(records[0].released, false);
  assert.equal(records[0].name, "Shown Name Two");
  assert.equal(plain("{{unclosed").leftover, true);
});

test("exact repeats merge into one record, with one summary flag", () => {
  const result = importGrastas([row(), row(), row()], options);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].id, "test-power");
  assert.deepEqual(result.flags, [
    "2 rows repeated an earlier row exactly and were merged.",
  ]);
});

test("same name with different stats becomes distinct variants with stable IDs", () => {
  const rows = [row(), row({ Stat2: "LCK" })];
  const a = importGrastas(rows, options).records;
  const b = importGrastas([...rows].reverse(), options).records;
  assert.equal(a.length, 2);
  assert.notEqual(a[0].id, a[1].id);
  assert.deepEqual(a.map((r) => r.id).sort(), b.map((r) => r.id).sort());
  assert.ok(a.every((r) => r.id.startsWith("test-power-")));
});

test("same stats, tier and type but different flags are left out for the owner to resolve", () => {
  const result = importGrastas([row(), row({ Shareable: "No" })], options);
  assert.equal(result.records.length, 0);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0].reason, /2 rows/);
});

test("rows without a name, and half-filled stats, are reported not guessed", () => {
  const result = importGrastas(
    [row({ Name: "" }), row({ Name: "Other", Value1: "abc" })],
    options,
  );
  assert.equal(result.skipped.length, 1);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].stats?.length, 1);
  assert.ok(
    result.flags.some((text) => /Stat1\/Value1 is incomplete/.test(text)),
  );
});

test("both export shapes are read, and the output fits the catalog schema", () => {
  assert.equal(rowsOf([row()]).length, 1);
  assert.equal(rowsOf({ cargoquery: [{ title: row() }] }).length, 1);
  assert.throws(() => rowsOf({ nope: 1 }));
  const { records } = importGrastas(
    [row(), row({ Name: "Another", Tier: "1" })],
    options,
  );
  const file = equipmentSchema.parse({
    schemaVersion: 1,
    version: "import-test",
    scope: "local",
    reviewedThrough: "3.18.0",
    reviewDate: "2026-12-17",
    grastas: records,
    ores: [],
    weapons: [],
    armor: [],
    badges: [],
  });
  assert.equal(file.grastas.length, 2);
  assert.match(
    reportText(importGrastas([row()], options), 1),
    /None is `verified`/,
  );
});

test("the ID comes from the name only, so a type or tier correction keeps it", () => {
  const a = importGrastas([row({ Tier: "3" })], options).records[0];
  const b = importGrastas([row({ Tier: "4", Type: "Defense" })], options)
    .records[0];
  assert.equal(a.id, b.id);
});

test("names with no Latin letters still get distinct stable IDs", () => {
  const { records, skipped } = importGrastas(
    [row({ Name: "炎の石" }), row({ Name: "氷の石" })],
    options,
  );
  assert.equal(skipped.length, 0);
  assert.equal(records.length, 2);
  assert.notEqual(records[0].id, records[1].id);
  assert.equal(
    records[0].id,
    importGrastas([row({ Name: "炎の石" })], options).records[0].id,
  );
});

test("entities are decoded and markup in a name skips the row instead of leaking into an ID", () => {
  assert.equal(
    importGrastas([row({ Name: "Fire &amp; Ice" })], options).records[0].name,
    "Fire & Ice",
  );
  const gem = importGrastas(
    [row({ Name: "{{Foo|bar}} Gem [[File:a.png]]" })],
    options,
  );
  assert.equal(gem.records[0].name, "Gem");
  const broken = importGrastas([row({ Name: "Odd {{unclosed" })], options);
  assert.equal(broken.records.length, 0);
  assert.match(broken.skipped[0].reason, /markup/);
});

test("out-of-range tiers are left out with a flag, the record stays", () => {
  for (const Tier of ["0", "10"]) {
    const { records, flags } = importGrastas([row({ Tier })], options);
    assert.equal("tier" in records[0], false);
    assert.ok(flags.some((text) => /from 1 to 9/.test(text)));
  }
});

test("unrecognised flag values are reported, not silently dropped", () => {
  const { records, flags } = importGrastas(
    [row({ Shareable: "Partial", Awakened: "Y" })],
    options,
  );
  assert.equal("shared" in records[0], false);
  assert.equal("awakened" in records[0], false);
  assert.equal(flags.length, 2);
});

test("percent and decimal stat values are kept with their unit", () => {
  const { records, flags } = importGrastas(
    [row({ Value1: "10%", Value2: "+2.5" })],
    options,
  );
  assert.deepEqual(records[0].stats, [
    { stat: "AAA", value: 10, unit: "percent" },
    { stat: "BBB", value: 2.5 },
  ]);
  assert.equal(flags.length, 0);
});

test("a row that is not an object stops the import so row numbers stay true", () => {
  assert.throws(() => rowsOf([row(), null, row()]), /Row 2/);
});

test("an export saved with unquoted keys is read, and broken files still fail", () => {
  const loose = '[\n{\nName: "A",\nValue1: 10\n}\n]';
  assert.deepEqual(parseExport(loose), [{ Name: "A", Value1: 10 }]);
  assert.deepEqual(parseExport('[{"Name":"A"}]'), [{ Name: "A" }]);
  assert.throws(() => parseExport("[{Name: }"));
});

// --- Weapons (synthetic rows shaped like the Cargo `Weapons` columns) ---
import { importWeapons } from "../scripts/equipment-import-weapons.ts";

const weapon = (patch: Record<string, unknown> = {}) => ({
  _pageName: "Test Blade",
  Id: "100000001",
  Type: "Sword",
  Name: "Test Blade",
  Level: 60,
  Atk: 155,
  MAtk: 19,
  Obtain: "Prose that must not be copied",
  Git: "",
  Unreleased: "No",
  SkillEnhance: "",
  MLevel: 0,
  MDates: "",
  TLevel: "",
  TDates: "",
  mTrueUnreleased: "No",
  ...patch,
});

test("a weapon row becomes a reported record keyed by the game's ID", () => {
  const { records, unmapped } = importWeapons([weapon()], options);
  assert.deepEqual(records[0], {
    id: "100000001-test-blade",
    name: "Test Blade",
    verification: "reported",
    evidence: [
      {
        kind: "community",
        url: "https://anothereden.wiki/w/Test_Blade",
        observedOn: "2026-12-17",
      },
    ],
    weaponType: "sword",
    atk: 155,
    matk: 19,
    released: true,
  });
  for (const left of ["Obtain", "mTrueUnreleased", "Level", "Git", "MDates"])
    assert.ok(unmapped.includes(left), left);
  assert.ok(!JSON.stringify(records).includes("prose"));
});

test("weapon type synonyms map, unknown types are flagged and left out", () => {
  const { records, flags } = importWeapons(
    [weapon({ Type: "Axe" }), weapon({ Id: "2", Type: "Whip" })],
    options,
  );
  assert.equal(records[0].weaponType, "ax");
  assert.equal("weaponType" in records[1], false);
  assert.ok(flags.some((text) => /"whip"/.test(text)));
});

test("empty stats stay unknown, repeats merge, clashes are left out", () => {
  const empty = importWeapons([weapon({ Atk: "", MAtk: "" })], options)
    .records[0];
  assert.equal("atk" in empty, false);
  assert.equal(importWeapons([weapon(), weapon()], options).records.length, 1);
  const clash = importWeapons([weapon(), weapon({ Atk: 1 })], options);
  assert.equal(clash.records.length, 1);
  assert.equal(clash.skipped.length, 1);
});

test("weapon IDs carry the name, so a sibling appearing later renames nothing", () => {
  const plain = importWeapons([weapon()], options).records[0];
  const both = importWeapons(
    [weapon(), weapon({ Name: "Test Blade (Reforged)", Atk: 200 })],
    options,
  );
  assert.equal(plain.id, "100000001-test-blade");
  assert.deepEqual(
    both.records.map((r) => r.id),
    ["100000001-test-blade", "100000001-test-blade-reforged"],
  );
  assert.ok(both.flags.some((text) => /1 game IDs are shared/.test(text)));
});

test("Manifest and True Manifest levels are carried when above zero, omitted otherwise", () => {
  const records = importWeapons(
    [
      weapon({ Id: "1", Name: "None", MLevel: 0, TLevel: null }),
      weapon({ Id: "2", Name: "Manifest", MLevel: 2, TLevel: null }),
      weapon({ Id: "3", Name: "True", MLevel: 0, TLevel: 1 }),
    ],
    options,
  ).records;
  assert.equal("manifestLevel" in records[0], false);
  assert.equal("trueManifestLevel" in records[0], false);
  assert.equal(records[1].manifestLevel, 2);
  assert.equal(records[2].trueManifestLevel, 1);
});

// --- Armor (synthetic rows shaped like the Cargo `Armor` columns) ---
import { importArmor } from "../scripts/equipment-import-armor.ts";

const armor = (patch: Record<string, unknown> = {}) => ({
  _pageName: "Test Ring",
  Type: "Ring",
  Name: "Test Ring",
  Level: 60,
  Def: 142,
  MDef: 175,
  Obtain: "Prose that must not be copied",
  Git: 94050,
  Unreleased: 0,
  ...patch,
});

test("an armor row becomes a reported record with facts only", () => {
  const { records, unmapped } = importArmor([armor()], options);
  assert.deepEqual(records[0], {
    id: "test-ring",
    name: "Test Ring",
    verification: "reported",
    evidence: [
      {
        kind: "community",
        url: "https://anothereden.wiki/w/Test_Ring",
        observedOn: "2026-12-17",
      },
    ],
    armorType: "ring",
    def: 142,
    mdef: 175,
    released: true,
  });
  assert.deepEqual(unmapped, ["Git", "Level", "Obtain"]);
});

test("armor: bangle and necklace map, unknown types are flagged, repeats merge, clashes are left out", () => {
  const { records, flags } = importArmor(
    [
      armor({ Type: "Bangle", Name: "A", _pageName: "A" }),
      armor({ Type: "Crown", Name: "B", _pageName: "B" }),
      armor({ Type: "Bangle", Name: "A", _pageName: "A" }),
    ],
    options,
  );
  assert.equal(records.length, 2);
  assert.equal(records[0].armorType, "bangle");
  assert.equal("armorType" in records[1], false);
  assert.ok(flags.some((text) => /"crown"/.test(text)));
  assert.ok(flags.some((text) => /1 rows repeated/.test(text)));
  const clash = importArmor([armor(), armor({ Def: 1 })], options);
  assert.equal(clash.records.length, 0);
  assert.equal(clash.skipped.length, 1);
});

test("armor: two items with the same name but different pages stay separate, and 'bracelet' is read as bangle with a flag", () => {
  const { records, flags } = importArmor(
    [
      armor({ _pageName: "Spirit Ring", Name: "Spirit Ring" }),
      armor({
        _pageName: "Spirit Ring (Plainie Island)",
        Name: "Spirit Ring",
        Def: 170,
      }),
      armor({ _pageName: "Odd", Name: "Odd", Type: "Bracelet" }),
    ],
    options,
  );
  assert.deepEqual(
    records.map((r) => r.id),
    ["spirit-ring", "spirit-ring-plainie-island", "odd"],
  );
  assert.equal(records[2].armorType, "bangle");
  assert.ok(flags.some((text) => /read as bangle/.test(text)));
});

test("armor: markup in a page title skips the row, non-Latin titles still get an ID, null stats with Unreleased stay unknown", () => {
  const markup = importArmor(
    [armor({ _pageName: "Foo &eacute; [[x]]", Name: "Foo" })],
    options,
  );
  assert.equal(markup.records.length, 0);
  assert.match(markup.skipped[0].reason, /page title/);
  const cjk = importArmor(
    [armor({ _pageName: "指輪", Name: "指輪" })],
    options,
  );
  assert.equal(cjk.records.length, 1);
  assert.match(cjk.records[0].id, /^a-/);
  const unreleased = importArmor(
    [armor({ Def: null, MDef: null, Unreleased: 1 })],
    options,
  ).records[0];
  assert.equal("def" in unreleased, false);
  assert.equal(unreleased.released, false);
  assert.equal(importArmor([armor({ Def: 0 })], options).records[0].def, 0);
});

test("a Valor Chant Grasta is tied to the character form its Connection names", () => {
  const resolveForm = formResolver([
    { id: "yuna", name: "Yuna", style: "NS" },
    { id: "yuna-as", name: "Yuna", style: "AS" },
    { id: "yukino-ac", name: "Yukino", style: "AC" },
    { id: "dun-ac-as", name: "Dunarith", style: "AC AS" },
    { id: "thill-es", name: "Thillelille", style: "ES" },
  ]);
  const options = { observedOn: "2026-12-17", resolveForm };
  const vc = (name: string, Connection: string, Type = "VC") =>
    row({ Name: name, Connection, Type });
  const result = importGrastas(
    [
      vc("One Proof", "Yuna"),
      vc("Two Proof", "Yuna (Another Style)"),
      vc("Three Proof", "Yukino (Alter)"),
      vc("Four Proof", "Dunarith (Alter) (Another Style)"),
      vc("Five Proof", "Thillelille (Extra Style)"),
      vc("Six Proof", "Nobody"),
      vc("Seven Proof", "Yuna (Mystery)"),
      // Other types use Connection for a skill or stance, so it never becomes a character link.
      vc("Eight Support", "Deploy: Crystalline Stance", "Support"),
    ],
    options,
  );
  const forms = (name: string) =>
    result.records.find((record) => record.name === name)?.restrictions?.forms;
  assert.deepEqual(forms("One Proof"), ["yuna"]);
  assert.deepEqual(forms("Two Proof"), ["yuna-as"]);
  assert.deepEqual(forms("Three Proof"), ["yukino-ac"]);
  assert.deepEqual(forms("Four Proof"), ["dun-ac-as"]);
  assert.deepEqual(forms("Five Proof"), ["thill-es"]);
  assert.equal(forms("Six Proof"), undefined);
  assert.equal(forms("Seven Proof"), undefined);
  assert.equal(forms("Eight Support"), undefined);
  assert.equal(result.records.length, 8);
  assert.equal(
    result.flags.filter((flag) => flag.includes("no character link")).length,
    2,
  );
  // Without a resolver the column is ignored, as before.
  const plainRun = importGrastas([vc("One Proof", "Yuna")], {
    observedOn: "2026-12-17",
  });
  assert.equal(plainRun.records[0].restrictions, undefined);
});

test("the form resolver also finds a form by its alias and honors explicit overrides", () => {
  const forms = [
    { id: "vares", name: "Azure Retainer", alias: "Vares", style: "NS" },
    { id: "necoco-ac", name: "Necoco", alias: "Noble Specturr", style: "AC" },
    { id: "necoco", name: "Necoco", style: "NS" },
  ];
  const resolve = formResolver(forms, { Nekoko: "necoco-ac", Ghost: "nope" });
  assert.deepEqual(resolve("Vares"), { formId: "vares" });
  assert.deepEqual(resolve("Azure Retainer"), { formId: "vares" });
  assert.deepEqual(resolve("Nekoko"), { formId: "necoco-ac" });
  assert.deepEqual(resolve("Necoco"), { formId: "necoco" });
  assert.match(resolve("Ghost").reason ?? "", /unknown form nope/);
  assert.match(resolve("Nobody").reason ?? "", /not in the character catalog/);
  assert.match(
    formResolver(forms)("Nekoko").reason ?? "",
    /not in the character/,
  );
});

test("the ore import keeps names and our own effect text only, tells + and - apart, and leaves out what is not equipped", () => {
  const ore = (patch: Record<string, unknown> = {}) => ({
    _pageName: "Sample Ore",
    Id: null,
    Image: "x.png",
    Type: "Grasta Upgrade Item",
    Name: "Sample Ore",
    Description: "Some wiki prose that must not be copied",
    Class: null,
    Obtain: ["Somewhere"],
    ...patch,
  });
  const result = importOres(
    [
      ore(),
      ore({ _pageName: "Plus Ore+", Name: "Plus Ore+" }),
      ore({ _pageName: "Plus Ore-", Name: "Plus Ore-" }),
      ore({ _pageName: "Bull&#039;s Eye Ore", Name: "Bull&#039;s Eye Ore" }),
      ore({ _pageName: "Reversion Ore", Name: "Reversion Ore" }),
      ore({ _pageName: "Sample Ore", Name: "Sample Ore" }),
      ore({ _pageName: "Grasta Attack", Name: "Power", Type: "Grasta Attack" }),
      ore({ _pageName: "Nameless", Name: "" }),
    ],
    { observedOn: "2026-12-17" },
  );
  assert.deepEqual(
    result.records.map((record) => record.id),
    ["sample-ore", "plus-ore-plus", "plus-ore-minus", "bull-s-eye-ore"],
  );
  assert.equal(result.records[3].name, "Bull's Eye Ore");
  for (const record of result.records) {
    assert.equal(record.verification, "reported");
    // Only an ore with a written effect carries one, and never the wiki text.
    assert.equal("effect" in record, record.id === "bull-s-eye-ore");
    assert.doesNotMatch(record.effect ?? "", /wiki prose/);
    assert.match(
      record.evidence[0]!.url ?? "",
      /^https:\/\/anothereden\.wiki\/w\//,
    );
  }
  assert.equal(result.skipped.length, 4);
  assert.match(result.skipped.map((s) => s.reason).join("|"), /Reversion Ore/);
  assert.match(result.skipped.map((s) => s.reason).join("|"), /repeats row 1/);
  assert.deepEqual(result.unmapped, []);
  assert.doesNotThrow(() =>
    equipmentSchema.parse({
      schemaVersion: 1,
      version: "t",
      scope: "local",
      reviewedThrough: "unknown",
      reviewDate: "2026-12-17",
      grastas: [],
      ores: result.records,
      weapons: [],
      armor: [],
      badges: [],
    }),
  );
});

test("an export with bare keys and a text value that spans lines still parses", () => {
  const saved = `[
{
_pageName: "Sample Ore",
Description: "First line
* Second: line with a colon
* Third",
Obtain: [
"a",
"b"
]
}
]`;
  const rows = rowsOf(parseExport(saved));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]._pageName, "Sample Ore");
  assert.match(String(rows[0].Description), /^First line\n\* Second: line/);
  assert.deepEqual(rows[0].Obtain, ["a", "b"]);
  assert.throws(() => parseExport("[{ not json"));
});
