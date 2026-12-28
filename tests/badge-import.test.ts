import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  badgeCalls,
  cleanEffect,
  importBadges,
  isStatLine,
  parameters,
} from "../scripts/equipment-import-badges.ts";
import { ownerBadges, withOwnerBadges } from "../scripts/owner-badges.ts";
import { badgeEffects } from "../scripts/badge-effects.ts";
import { equipmentSchema } from "../src/features/catalog/equipment.ts";

const page = (body: string) =>
  `<mediawiki><page><title>Badgelist</title><revision><text xml:space="preserve">${body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")}</text></revision></page></mediawiki>`;
const options = { observedOn: "2026-12-17" };

test("calls are found by matching braces, so a nested template or link does not cut one short", () => {
  const text = `intro {{Badge|filter=stat |name=A |effect=HP +1 {{status icon|x|s}} [[L|text]] |location=[[Place|Here]] }}<!---->{{Badge|filter=skill |name=B |effect=Obtain [[Skill]] |location=
<ul><li>x</li></ul> }} {{Row|colspan=3}}`;
  const calls = badgeCalls(text);
  assert.equal(calls.length, 2);
  const first = parameters(calls[0]!);
  assert.equal(first.name?.trim(), "A");
  assert.match(first.effect ?? "", /status icon/);
  assert.equal(cleanEffect(first.effect ?? ""), "HP +1 text");
});

test("stat lines are data and kept; prose is not accepted without our own sentence", () => {
  assert.equal(isStatLine("PWR +30, SPD +30"), true);
  assert.equal(isStatLine("Stats +20 except HP/MP"), true);
  assert.equal(
    isStatLine("Critical rate +70% and Weak Point Damage +30%"),
    true,
  );
  assert.equal(isStatLine("Damage increased according to turns passed"), false);
  const result = importBadges(
    page(
      `{{Badge|filter=mixed |name=Prose |effect=Wiki prose that must not be copied |location=x }}`,
    ),
    options,
  );
  assert.equal(result.records[0]?.effect, undefined);
  assert.match(result.flags.join("|"), /no effect written yet/);
});

test("badges: unknown values keep no effect, skills teach, repeats merge, same names stay apart", () => {
  const result = importBadges(
    page(`
{{Badge|filter=stat |name=HP |effect=HP +300 |location=a }}
{{Badge|filter=stat |name=HP |effect=HP +2000 |location=b }}
{{Badge|filter=stat |name=HP |effect=HP +2000 |location=c }}
{{Badge|filter=stat|name=PWR |effect=PWR +?|location=d }}
{{Badge|filter=skill |name=Rally |effect=Obtain [[Rally]] |location=e }}
{{Badge|filter=elementResist |name=Fire Type Resistance |effect=Fire resistance +10% |location=f }}
{{Badge|filter=exp/git |name=Obtained EXP+ |effect=Individual EXP +5% |location=g }}
{{Badge|filter=ore |name=Enemy Encounter- |effect=raw |location=h }}
`),
    options,
  );
  const byName = (name: string) =>
    result.records.filter((r) => r.name === name);
  assert.equal(byName("HP").length, 2);
  assert.deepEqual(
    byName("HP").map((r) => r.id),
    ["hp-hp-plus-300", "hp-hp-plus-2000"],
  );
  const unknown = result.records.find((r) => r.name === "PWR (value unknown)");
  assert.equal(unknown?.effect, undefined);
  assert.equal(unknown?.id, "pwr-pwr-plus-unknown");
  assert.equal(byName("Rally")[0]?.effect, "Teaches the skill Rally.");
  assert.equal(byName("Rally")[0]?.category, "skill");
  assert.equal(byName("Fire Type Resistance")[0]?.category, "element-resist");
  assert.equal(byName("Obtained EXP+")[0]?.category, "exp-git");
  assert.match(result.flags.join("|"), /1 rows repeated/);
  assert.equal(result.total, 8);
  assert.equal(result.skipped.length, 0);
});

test("the published catalog: every badge has a category, only unknown values lack an effect, and each own sentence is used", async () => {
  const catalog = equipmentSchema.parse(
    JSON.parse(await readFile("public/data/equipment.v1.json", "utf8")),
  );
  assert.ok(catalog.badges.length > 200);
  assert.deepEqual(
    catalog.badges.filter((badge) => !badge.category).map((b) => b.id),
    [],
  );
  assert.deepEqual(
    catalog.badges
      .filter(
        (badge) => !badge.effect && !badge.name.endsWith("(value unknown)"),
      )
      .map((badge) => badge.id),
    [],
  );
  const ids = new Set(catalog.badges.map((badge) => badge.id));
  assert.equal(ids.size, catalog.badges.length);
  assert.deepEqual(
    Object.keys(badgeEffects).filter((id) => !ids.has(id)),
    [],
  );
  for (const badge of catalog.badges)
    assert.ok((badge.effect ?? "").length <= 140, badge.id);
  // What the owner reported is published as it is written, and a second pass adds nothing.
  for (const { badge } of ownerBadges)
    assert.deepEqual(
      catalog.badges.find((entry) => entry.id === badge.id),
      badge,
    );
  assert.deepEqual(withOwnerBadges(catalog.badges), catalog.badges);
});
