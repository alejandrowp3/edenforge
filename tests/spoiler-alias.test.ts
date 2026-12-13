import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { visibleAlias } from "../src/features/catalog/display.ts";
import { catalogSchema, type Form } from "../src/features/catalog/schema.ts";
import { formLabel } from "../src/features/collection/identities.ts";
import { formView } from "../src/features/strategy-requests/builder/present.ts";
import {
  inspectSnapshot,
  matchInspected,
} from "../src/features/strategy-requests/inspection.ts";
import { buildCollectionTiles } from "../src/features/strategy-requests/public-collection.ts";
import { snapshotSchema } from "../src/features/strategy-requests/schema.ts";
import { formTitle } from "../src/features/team-builder/present.ts";
import { publicTeamSchema } from "../src/features/team-sharing/projection.ts";
import { buildTeamView } from "../src/features/team-sharing/view.ts";

const catalog = catalogSchema.parse(
  JSON.parse(await readFile("public/data/characters.v1.json", "utf8")),
);
const forms = new Map<string, Form>(catalog.forms.map((f) => [f.id, f]));
const vares = forms.get("vares")!;
const alter = catalog.forms.find((f) => f.style === "AC" && f.alias)!;

/** Every string a presentation model would put on screen or in a label. */
const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(strings)
      : [];
const shown = (value: unknown) => strings(value).join("\n");

test("the catalog keeps Vares as a search alias and Azure Retainer as the name", () => {
  assert.deepEqual(
    [vares.id, vares.identityId, vares.sourceId, vares.name, vares.alias],
    ["vares", "vares", vares.sourceId, "Azure Retainer", "Vares"],
  );
  assert.equal(visibleAlias(vares), undefined);
  assert.equal(visibleAlias(alter), alter.alias);
  assert.equal(formTitle(vares), "Azure Retainer");
  assert.equal(formTitle(alter), `${alter.name} · ${alter.alias}`);
  assert.equal(
    formLabel(vares, "Normal Style"),
    "Azure Retainer · Normal Style",
  );
});

test("Strategy Request views show Azure Retainer and keep Alter titles", () => {
  const snapshot = snapshotSchema.parse({
    version: 1,
    disclosure: { stellar: true, rarity: true, points: true },
    forms: [
      { formId: alter.id, awakened: true, rarity: 5, points: 3 },
      { formId: "vares", awakened: true, rarity: 5, points: 2 },
    ].sort((a, b) => a.formId.localeCompare(b.formId)),
  });
  const tiles = buildCollectionTiles(snapshot, catalog);
  const views = [vares.id, alter.id].map((id) => formView(id, forms, catalog));
  const rows = inspectSnapshot(snapshot, forms);
  for (const model of [
    tiles,
    views,
    rows.map(({ name, alias, availability }) => ({
      name,
      alias,
      availability,
    })),
  ])
    assert.doesNotMatch(shown(model), /Vares/);
  assert.equal(tiles.find((t) => t.formId === "vares")?.detail, "Normal Style");
  assert.equal(tiles.find((t) => t.formId === alter.id)?.detail, alter.alias);
  assert.equal(views[0].detail, "Normal Style");
  assert.equal(views[1].detail, alter.alias);
  assert.equal(rows.find((r) => r.formId === alter.id)?.alias, alter.alias);
  // Searching the spoiler name still finds the form, without displaying it.
  const found = matchInspected(rows, "vares");
  assert.deepEqual(
    found.map((r) => r.formId),
    ["vares"],
  );
  assert.equal(found[0].alias, null);
});

test("shared and previewed teams show Azure Retainer and keep Alter titles", () => {
  const team = publicTeamSchema.parse({
    version: 1,
    name: "Synthetic team",
    slots: [
      { assignment: { formId: "vares" } },
      { assignment: { formId: alter.id } },
      { assignment: null },
      { assignment: null },
      { assignment: null },
      { assignment: null },
    ],
    sidekicks: { main: null, sub: null },
  });
  const view = buildTeamView(team, forms);
  // The raw catalog form rides along for portraits and elements; the view renders only its name from it.
  const slots = [...view.front, ...view.reserve].map(({ form, ...slot }) => ({
    ...slot,
    formName: form?.name,
  }));
  assert.doesNotMatch(shown(slots), /Vares/);
  assert.equal(view.front[0].name, "Azure Retainer");
  assert.equal(view.front[0].alias, undefined);
  assert.equal(view.front[1].alias, alter.alias);
});

test("player-authored text containing the name is left as written", () => {
  const team = publicTeamSchema.parse({
    version: 1,
    name: "Vares carry",
    strategyNotes: "Vares opens.",
    slots: [
      { assignment: { formId: "vares", notes: "Vares buffs" } },
      ...Array.from({ length: 5 }, () => ({ assignment: null })),
    ],
    sidekicks: { main: null, sub: null },
  });
  const view = buildTeamView(team, forms);
  assert.equal(view.name, "Vares carry");
  assert.equal(view.front[0].note, "Vares buffs");
});
