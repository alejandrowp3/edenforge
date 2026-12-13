import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { formSchema, type Form } from "../src/features/catalog/schema.ts";
import {
  awakeningRecord,
  awakeningRecordText,
} from "../src/features/collection/awakening.ts";
import { applyOperation } from "../src/features/collection/cloud-model.ts";
import { guardEdit, planEdit } from "../src/features/collection/edits.ts";
import {
  byLowestCompletion,
  groupIdentities,
} from "../src/features/collection/identities.ts";
import {
  exportCollection,
  readCollection,
  restoreChange,
  type Change,
  type Collection,
} from "../src/features/collection/model.ts";
import { awakeningStats } from "../src/features/collection/stats.ts";
import { availabilityOf } from "../src/features/strategy-requests/status.ts";
import { formationIssues } from "../src/features/team-builder/formation.ts";
import {
  createTeam,
  setSidekick,
} from "../src/features/team-builder/operations.ts";
import {
  sidekickIds,
  sidekickStatus,
} from "../src/features/team-builder/sidekicks.ts";

const form = (id: string, identityId: string, stellar?: boolean): Form =>
  formSchema.parse({
    id,
    identityId,
    sourceId: id,
    name: identityId,
    style: "NS",
    elements: ["fire"],
    ...(stellar === undefined ? {} : { stellar }),
  });
const forms = [
  form("eligible", "eligible", true),
  form("ineligible", "ineligible", false),
  form("unknown", "unknown"),
];
const eligible = (id: string) => id === "eligible";
const apply = (collection: Collection, change: ReturnType<typeof planEdit>) =>
  ({
    forms: Object.fromEntries(
      Object.entries({ ...collection.forms, ...change?.forms }).filter(
        ([, value]) => value !== undefined,
      ),
    ),
    points: collection.points,
  }) as Collection;
const legacy: Collection = {
  forms: {
    eligible: { owned: true, stellar: true },
    ineligible: { owned: true, stellar: true },
    unknown: { owned: true, stellar: true },
    plain: { owned: true },
  },
  points: {},
};

test("a new Stellar Awakening is accepted only for a confirmed-eligible form", () => {
  const empty: Collection = { forms: {}, points: {} };
  for (const id of ["ineligible", "unknown", "not-in-catalog"])
    assert.equal(
      guardEdit(empty, { kind: "awaken", id, awakened: true }, eligible),
      null,
      id,
    );
  const allowed = { kind: "awaken", id: "eligible", awakened: true } as const;
  assert.equal(guardEdit(empty, allowed, eligible), allowed);
});

test("the details form cannot add an awakening to an unconfirmed form but keeps its other fields", () => {
  const edit = guardEdit(
    legacy,
    {
      kind: "details",
      id: "plain",
      identityId: "plain",
      patch: { rarity: 4, stellar: true },
      points: 3,
    },
    eligible,
  );
  assert.deepEqual(edit?.kind === "details" && edit.patch, { rarity: 4 });
});

test("legacy records survive rarity edits, ownership removed and restored, and bulk ownership", () => {
  for (const id of ["ineligible", "unknown"]) {
    const rarity = guardEdit(
      legacy,
      { kind: "details", id, identityId: id, patch: { rarity: 5 }, points: 7 },
      eligible,
    );
    assert.deepEqual(planEdit(legacy, rarity!)?.forms?.[id], {
      owned: true,
      stellar: true,
      rarity: 5,
    });

    // Clearing ownership keeps the saved progression; restoring it shows the record again.
    const off = apply(legacy, planEdit(legacy, { kind: "toggle", id }));
    assert.deepEqual(off.forms[id], { owned: false, stellar: true });
    const on = apply(off, planEdit(off, { kind: "toggle", id }));
    assert.deepEqual(on.forms[id], { owned: true, stellar: true });
    // A form whose record survives may be re-awakened; this is not a new unsupported claim.
    assert.notEqual(
      guardEdit(off, { kind: "awaken", id, awakened: true }, eligible),
      null,
    );
  }
  assert.equal(planEdit(legacy, { kind: "bulk", ids: ["unknown"] }), null);
  assert.deepEqual(
    planEdit(legacy, { kind: "bulk", ids: ["new-form"] })?.forms,
    { "new-form": { owned: true } },
  );
});

test("clearing an unsupported record removes only the awakening, and Undo restores it", () => {
  const clear = guardEdit(
    legacy,
    { kind: "awaken", id: "unknown", awakened: false },
    eligible,
  );
  const patch = planEdit(legacy, clear!);
  assert.deepEqual(patch?.forms?.unknown, { owned: true });
  const cleared = apply(legacy, patch);
  // After clearing, the record cannot be created again through an ordinary edit.
  assert.equal(
    guardEdit(
      cleared,
      { kind: "awaken", id: "unknown", awakened: true },
      eligible,
    ),
    null,
  );
  // Undo restores the exact previous value on the device and through the Cloud patch contract.
  const change: Change = {
    epoch: 0,
    forms: {
      unknown: { before: legacy.forms.unknown, after: { owned: true } },
    },
    points: {},
  };
  assert.deepEqual(restoreChange(cleared, change)?.forms.unknown, {
    owned: true,
    stellar: true,
  });
  const undone = applyOperation(cleared, {
    kind: "patch",
    patch: { forms: { unknown: { owned: true, stellar: true } }, points: {} },
  });
  assert.deepEqual(undone.forms.unknown, { owned: true, stellar: true });
});

test("import, export, Cloud replacement keep legacy records unchanged", () => {
  const text = exportCollection(legacy);
  assert.deepEqual(readCollection(text), legacy);
  assert.deepEqual(
    applyOperation(
      { forms: {}, points: {} },
      {
        kind: "replace",
        collection: legacy,
      },
    ),
    legacy,
  );
  // An unrelated Cloud patch does not disturb a legacy record on another field.
  const patched = applyOperation(legacy, {
    kind: "patch",
    patch: { forms: { unknown: { rarity: 5 } }, points: {} },
  });
  assert.deepEqual(patched.forms.unknown, {
    owned: true,
    stellar: true,
    rarity: 5,
  });
});

test("unsupported records never count as verified and are labelled apart", () => {
  const stats = awakeningStats(forms, legacy);
  assert.equal(stats.verifiedEligible, 1);
  assert.equal(stats.awakenedVerified, 1);
  assert.equal(stats.awakenedUnconfirmed, 1);
  assert.equal(stats.awakenedUnavailable, 1);

  assert.equal(awakeningRecord(true, true), "verified");
  assert.equal(awakeningRecord(undefined, true), "unconfirmed");
  assert.equal(awakeningRecord(false, true), "disputed");
  assert.equal(awakeningRecord(undefined, false), "none");
  assert.equal(awakeningRecordText.verified.label, "Stellar Awakened");
  for (const state of ["unconfirmed", "disputed"] as const) {
    const { label, short } = awakeningRecordText[state];
    assert.doesNotMatch(label + short, /^Stellar Awakened$|\byou\b/);
    assert.match(label, /recorded/);
  }
});

test("a Strategy Request snapshot shows an unsupported awakening as recorded, not as a fact", () => {
  const catalog = new Map(forms.map((entry) => [entry.id, entry]));
  const entry = (formId: string) => ({
    formId,
    awakened: true,
    rarity: null,
    points: null,
  });
  const state = (id: string) => {
    const status = availabilityOf(entry(id) as never, id, catalog);
    return status.ownership === "owned" ? status.awakening : null;
  };
  assert.equal(state("eligible"), "awakened");
  assert.equal(state("unknown"), "awakened-unconfirmed");
  assert.equal(state("ineligible"), "awakened-not-eligible");
  assert.equal(state("not-in-catalog"), "awakened-unconfirmed");
});

test("Lowest completion sorts by owned share, not by the number of missing forms", () => {
  const identities = groupIdentities([
    form("a-1", "alpha"),
    form("a-2", "alpha"),
    form("a-3", "alpha"),
    form("b-1", "beta"),
    form("b-2", "beta"),
    form("c-1", "gamma"),
    form("d-1", "delta"),
  ]);
  const owned = new Set(["a-1", "a-2", "b-1", "c-1"]);
  assert.deepEqual(
    byLowestCompletion(identities, (id) => owned.has(id)).map((i) => i.id),
    // delta 0/1, beta 1/2, alpha 2/3 (one missing, like beta, but a higher share), gamma 1/1
    ["delta", "beta", "alpha", "gamma"],
  );
});

test("Sidekick warnings cover the unverified setups without claiming the rest is validated", () => {
  const known = (formId: string) => ({ kind: "catalog", formId }) as const;
  const custom = { kind: "user-defined", name: "Event friend" } as const;
  const warnings = (main: unknown, sub: unknown) => {
    let team = createTeam("team", "Plan");
    if (main) team = setSidekick(team, "main", main as never, null);
    if (sub) team = setSidekick(team, "sub", sub as never, null);
    return formationIssues(team, new Map(), sidekickIds).map(
      (issue) => (issue as { code?: string }).code ?? issue.kind,
    );
  };
  assert.deepEqual(warnings(known("kumos"), known("jilya")), []);
  assert.deepEqual(warnings(null, known("jilya")), [
    "sidekick-assignment-unverified",
  ]);
  assert.deepEqual(warnings(known("kumos"), known("kumos-as")), [
    "sidekick-assignment-unverified",
  ]);
  assert.deepEqual(warnings(known("kumos"), known("retired")), [
    "sidekick-form",
  ]);
  assert.deepEqual(warnings(known("kumos"), custom), ["user-defined-sidekick"]);
  assert.deepEqual(warnings(known("kumos"), null), []);
  for (const reference of [known("kumos"), known("retired"), custom, null])
    assert.doesNotMatch(
      sidekickStatus(reference),
      /candidate|screenshot|team-local|verified/i,
    );
});

test("Character Build is development-only and the removed sort is gone", async () => {
  const shell = await readFile("src/components/app-shell.tsx", "utf8");
  const entry = await readFile("src/features/collection/entry.tsx", "utf8");
  const filters = await readFile("src/features/collection/filters.tsx", "utf8");
  assert.match(
    shell,
    /item\.key !== "build" \|\| process\.env\.NODE_ENV === "development"/,
  );
  assert.doesNotMatch(entry, /^import \{ BuildPreview \}/m);
  assert.match(entry, /process\.env\.NODE_ENV === "development"\s+\? dynamic/);
  assert.doesNotMatch(filters, /Catalog order|"catalog"|Missing first/);
  assert.match(filters, /form\.stellar !== true \|\|/);
});
