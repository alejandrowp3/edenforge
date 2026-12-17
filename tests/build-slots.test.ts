import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildEntries,
  withCatalogEdit,
  withTypedLines,
} from "../src/features/team-builder/build.ts";
import {
  equippableBy,
  slotLocked,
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

test("the second badge and the fourth Grasta unlock at 120 and 200 recorded points", () => {
  assert.equal(slotLocked(0, undefined), false);
  assert.equal(slotLocked(120, undefined), true);
  assert.equal(slotLocked(120, 119), true);
  assert.equal(slotLocked(120, 120), false);
  assert.equal(slotLocked(200, 105), true);
  assert.equal(slotLocked(200, 200), false);
});
