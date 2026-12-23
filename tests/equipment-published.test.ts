import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { equipmentSchema } from "../src/features/catalog/equipment.ts";
import {
  buildSchema,
  withCatalogEdit,
} from "../src/features/team-builder/build.ts";
import { communitySources } from "../src/features/policy/credits.ts";

const catalog = equipmentSchema.parse(
  JSON.parse(
    readFileSync(
      new URL("../public/data/equipment.v1.json", import.meta.url),
      "utf8",
    ),
  ),
);

test("the published equipment catalog is valid, reported only, and cites a credited host", () => {
  assert.ok(catalog.weapons.length > 1000 && catalog.armor.length > 300);
  const all = [...catalog.grastas, ...catalog.weapons, ...catalog.armor];
  assert.ok(all.every((record) => record.verification === "reported"));
  const credited = new Set(communitySources.flatMap((source) => source.hosts));
  for (const record of all)
    for (const entry of record.evidence)
      assert.ok(credited.has(new URL(entry.url!).host), entry.url);
});

test("picking a catalog item records the catalog version; a weapon is replaced; removing the last one drops the version", () => {
  const weapon = catalog.weapons[0];
  const other = catalog.weapons[1];
  const pick = (id: string) => ({
    add: { domain: "weapons" as const, id },
    catalogVersion: catalog.version,
  });
  const first = withCatalogEdit(undefined, "weapon", pick(weapon.id));
  assert.deepEqual(first.weapon, {
    kind: "catalog",
    domain: "weapons",
    id: weapon.id,
  });
  assert.equal(first.catalogVersion, catalog.version);
  const second = withCatalogEdit(first, "weapon", pick(other.id));
  assert.equal(second.weapon?.kind === "catalog" && second.weapon.id, other.id);
  const none = withCatalogEdit(second, "weapon", {
    remove: { kind: "catalog", domain: "weapons", id: other.id },
  });
  assert.equal(none.weapon, undefined);
  assert.equal(none.catalogVersion, undefined);
  assert.ok(buildSchema.safeParse(none).success);
});

test("lists get an item once, keep typed names, and reject a wrong domain", () => {
  const armor = catalog.armor[0];
  const add = {
    add: { domain: "armor" as const, id: armor.id },
    catalogVersion: catalog.version,
  };
  const typed = {
    armor: [{ kind: "user-defined" as const, name: "My ring" }],
  };
  const once = withCatalogEdit(
    withCatalogEdit(typed, "armor", add),
    "armor",
    add,
  );
  assert.equal(once.armor?.length, 2);
  assert.equal(once.armor?.[1].kind, "catalog");
  assert.throws(() =>
    withCatalogEdit(undefined, "armor", {
      add: { domain: "weapons" as const, id: catalog.weapons[0].id },
      catalogVersion: catalog.version,
    }),
  );
});
