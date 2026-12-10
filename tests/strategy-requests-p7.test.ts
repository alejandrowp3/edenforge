import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { catalogSchema, type Form } from "../src/features/catalog/schema.ts";
import {
  affectedSelections,
  buildEnvelope,
  chooseSidekick,
  draftFromEnvelope,
  draftReducer,
  emptyDraft,
  needsReview,
  pick,
  type Draft,
} from "../src/features/strategy-requests/builder/draft.ts";
import { contributorMessage } from "../src/features/strategy-requests/builder/messages.ts";
import { formView } from "../src/features/strategy-requests/builder/present.ts";
import {
  availabilityIn,
  indexSnapshot,
} from "../src/features/strategy-requests/builder/snapshot-index.ts";
import {
  clearAccountDrafts,
  draftKey,
  draftLifetimeMs,
  readDraft,
  removeDraft,
  restoreDraft,
  writeDraft,
} from "../src/features/strategy-requests/builder/storage.ts";
import { newStrategyCommandId } from "../src/features/strategy-requests/api.ts";
import { buildCollectionTiles } from "../src/features/strategy-requests/public-collection.ts";
import {
  proposalEnvelopeSchema,
  snapshotSchema,
  type ProposalEnvelope,
} from "../src/features/strategy-requests/schema.ts";
import { formAvailability } from "../src/features/strategy-requests/status.ts";

const catalog = catalogSchema.parse(
  JSON.parse(readFileSync("public/data/characters.v1.json", "utf8")),
);
const forms = new Map<string, Form>(catalog.forms.map((f) => [f.id, f]));
// One form per identity, so fixtures never trip the identity rule by accident.
const ids = [
  ...new Map(catalog.forms.map((f) => [f.identityId, f.id] as const)).values(),
].filter((id) => !id.startsWith("akane") && !id.startsWith("dewey"));

const snapshot = snapshotSchema.parse({
  version: 1,
  disclosure: { stellar: true, rarity: false, points: true },
  forms: [
    { formId: "akane", awakened: true, rarity: null, points: 12 },
    { formId: "dewey-ac", awakened: null, rarity: null, points: null },
    { formId: ids[10], awakened: false, rarity: null, points: 0 },
    {
      formId: "fixture-missing-form",
      awakened: false,
      rarity: null,
      points: 3,
    },
  ],
});

test("the snapshot index answers exactly as the linear lookup, absent means not shared as owned", () => {
  const index = indexSnapshot(snapshot, 4);
  assert.equal(index.version, 4);
  assert.equal(index.forms.size, 4);
  for (const formId of [...ids.slice(0, 40), "fixture-missing-form", "akane"])
    assert.deepEqual(
      availabilityIn(index, formId, forms),
      formAvailability(snapshot, formId, forms),
    );
  assert.deepEqual(availabilityIn(index, "akane-as", forms), {
    ownership: "not-shared-as-owned",
  });
  // Undisclosed values stay unknown, never false or zero; a disclosed zero stays zero.
  const dewey = availabilityIn(index, "dewey-ac", forms);
  assert.equal(dewey.ownership, "owned");
  assert.equal(dewey.ownership === "owned" && dewey.awakening, "unknown");
  const zero = availabilityIn(index, ids[10], forms);
  assert.equal(zero.ownership === "owned" && zero.points, 0);
  assert.equal(zero.ownership === "owned" && zero.rarity, null);
});

test("an unknown catalog id is kept and never given invented character information", () => {
  const view = formView("fixture-missing-form", forms, catalog);
  assert.equal(view.known, false);
  assert.equal(view.name, "Unknown form");
  assert.equal(view.portrait, null);
  assert.equal(view.element, undefined);
  const tiles = buildCollectionTiles(snapshot, catalog);
  assert.ok(tiles.some((t) => t.formId === "fixture-missing-form" && !t.known));
});

test("the index is built once; a large snapshot looks up in constant time", () => {
  const large = snapshotSchema.parse({
    version: 1,
    disclosure: { stellar: false, rarity: false, points: false },
    forms: Array.from({ length: 2500 }, (_, i) => ({
      formId: `form-${i}`,
      awakened: null,
      rarity: null,
      points: null,
    })),
  });
  const index = indexSnapshot(large, 1);
  const start = performance.now();
  for (let i = 0; i < 2500; i++) availabilityIn(index, `form-${i}`, forms);
  assert.ok(
    performance.now() - start < 50,
    "2,500 lookups stay well under a frame",
  );
});

test("pick: place advances to the next empty slot, the same tile removes, replace stays", () => {
  let draft = emptyDraft(3);
  let step = pick(draft, "akane", forms);
  assert.deepEqual(step.result, { kind: "placed", position: 0 });
  draft = step.draft;
  assert.equal(draft.selected, 1);
  draft = pick(draft, ids[10], forms).draft;
  assert.deepEqual(draft.slots.slice(0, 2), ["akane", ids[10]]);
  // Replace in an occupied slot keeps the selection there.
  draft = draftReducer(draft, { type: "select", position: 1 });
  step = pick(draft, ids[11], forms);
  assert.deepEqual(step.result, {
    kind: "replaced",
    position: 1,
    previous: ids[10],
  });
  assert.equal(step.draft.selected, 1);
  // The same tile again takes it out and selects its slot.
  step = pick(step.draft, "akane", forms);
  assert.deepEqual(step.result, { kind: "removed", position: 0 });
  assert.equal(step.draft.slots[0], null);
  assert.equal(step.draft.selected, 0);
});

test("pick follows the Team Builder identity rules", () => {
  let draft = pick(emptyDraft(1), "akane", forms).draft;
  // Another style of an ordinary identity in another slot is refused and changes nothing.
  const refused = pick(draft, "akane-as", forms);
  assert.deepEqual(refused.result, { kind: "conflict", other: 0 });
  assert.equal(refused.draft, draft);
  // The same identity in the selected slot is a style replacement.
  draft = draftReducer(draft, { type: "select", position: 0 });
  assert.equal(pick(draft, "akane-as", forms).draft.slots[0], "akane-as");
  // Alters are allowed with a warning.
  draft = pick(emptyDraft(1), "dewey-ac", forms).draft;
  const alter = pick(draft, "dewey-ac-as", forms);
  assert.equal(alter.result.kind, "alter-warning");
  assert.deepEqual(alter.draft.slots.slice(0, 2), ["dewey-ac", "dewey-ac-as"]);
  // An id the catalog does not know can still be placed and is kept as is.
  assert.equal(
    pick(emptyDraft(1), "fixture-missing-form", forms).draft.slots[0],
    "fixture-missing-form",
  );
});

test("remove and clear", () => {
  let draft = emptyDraft(1);
  for (const id of ids.slice(20, 23)) draft = pick(draft, id, forms).draft;
  draft = draftReducer(draft, { type: "remove", position: 1 });
  assert.deepEqual(draft.slots.slice(0, 3), [ids[20], null, ids[22]]);
  assert.equal(draft.selected, 1);
  draft = draftReducer(draft, { type: "clear" });
  assert.ok(draft.slots.every((s) => s === null));
  assert.equal(draft.selected, 0);
});

test("Sidekicks move instead of duplicating, and two styles are allowed with a warning", () => {
  let draft = emptyDraft(1);
  draft = chooseSidekick(draft, "main", {
    kind: "catalog",
    formId: "choco",
  }).draft;
  const moved = chooseSidekick(draft, "sub", {
    kind: "catalog",
    formId: "choco",
  });
  assert.deepEqual(moved.result, { kind: "moved", from: "main" });
  assert.deepEqual(moved.draft.sidekicks, {
    main: null,
    sub: { kind: "catalog", formId: "choco" },
  });
  assert.equal(
    chooseSidekick(moved.draft, "sub", { kind: "catalog", formId: "choco" })
      .result.kind,
    "same",
  );
  draft = chooseSidekick(emptyDraft(1), "main", {
    kind: "catalog",
    formId: "gunce",
  }).draft;
  assert.equal(
    chooseSidekick(draft, "sub", { kind: "catalog", formId: "gunce-as" }).result
      .kind,
    "both-styles",
  );
  assert.equal(chooseSidekick(draft, "main", null).draft.sidekicks.main, null);
});

const rich: ProposalEnvelope = proposalEnvelopeSchema.parse({
  version: 1,
  team: {
    version: 1,
    name: "Barrier break",
    purpose: "Superboss",
    strategyNotes: "Break first.",
    slots: [
      { intent: "Breaker", assignment: { formId: "akane", notes: "Opens." } },
      { assignment: { formId: ids[10], notes: "Second." } },
      { assignment: null },
      { assignment: { formId: "fixture-missing-form" } },
      { assignment: null },
      { intent: "Spare", assignment: null },
    ],
    sidekicks: {
      main: { kind: "user-defined", name: "Pal", style: "Kind" },
      sub: { kind: "catalog", formId: "choco" },
    },
  },
  guidance: {
    phases: [
      { title: "One", steps: [{ text: "Break", turn: 1, actors: [0, 3] }] },
      { steps: [{ anotherForce: true }, { text: "Same turn", turn: 1 }] },
    ],
  },
  videos: [{ id: "dQw4w9WgXcQ", start: 75, note: "Phase one" }],
});

test("editing an envelope preserves guidance, videos, intents, notes, purpose and unknown ids", () => {
  const draft = draftFromEnvelope(rich, "Mira", 2);
  const built = buildEnvelope(draft);
  assert.ok(built.ok);
  assert.deepEqual(built.envelope, rich);
  // Replacing a character drops that slot's note (it was about the previous one) and nothing else.
  const changed = buildEnvelope(
    pick(draftReducer(draft, { type: "select", position: 1 }), ids[11], forms)
      .draft,
  );
  assert.ok(changed.ok);
  assert.deepEqual(changed.envelope.team.slots[1], {
    assignment: { formId: ids[11] },
  });
  assert.deepEqual(changed.envelope.guidance, rich.guidance);
  assert.deepEqual(changed.envelope.videos, rich.videos);
  assert.deepEqual(changed.envelope.team.slots[0], rich.team.slots[0]);
  assert.equal(
    changed.envelope.team.slots[3].assignment?.formId,
    "fixture-missing-form",
  );
});

test("a quick envelope: explicit requirements and the generated team name", () => {
  let draft = emptyDraft(1);
  assert.deepEqual(buildEnvelope(draft), {
    ok: false,
    problem: "no-character",
  });
  draft = pick(draft, "akane", forms).draft;
  assert.deepEqual(buildEnvelope(draft), { ok: false, problem: "no-alias" });
  draft = draftReducer(draft, {
    type: "text",
    field: "alias",
    value: "  Mira  ",
  });
  const built = buildEnvelope(draft);
  assert.ok(built.ok);
  assert.equal(built.alias, "Mira");
  assert.equal(built.envelope.team.name, "Team by Mira");
  assert.equal(built.envelope.team.strategyNotes, undefined);
  assert.equal(built.envelope.guidance, undefined);
  assert.equal(built.envelope.videos, undefined);
  // A name the server generated reads back as no name of the author's own.
  assert.equal(draftFromEnvelope(built.envelope, "Mira", 1).name, "");
});

test("rebase: affected selections are flagged, never swapped, and review is explicit", () => {
  let draft = emptyDraft(3);
  for (const id of ["akane", ids[10], "dewey-ac"])
    draft = pick(draft, id, forms).draft;
  draft = draftReducer(draft, {
    type: "text",
    field: "explanation",
    value: "Keep me",
  });
  const next = indexSnapshot(
    snapshotSchema.parse({
      ...snapshot,
      forms: snapshot.forms.filter((f) => f.formId !== ids[10]),
    }),
    4,
  );
  assert.equal(needsReview(draft, indexSnapshot(snapshot, 3)), false);
  assert.equal(needsReview(draft, next), true);
  assert.deepEqual(affectedSelections(draft, next), [
    { position: 1, formId: ids[10] },
  ]);
  // Nothing is changed by the analysis itself.
  assert.equal(draft.slots[1], ids[10]);
  assert.equal(draft.explanation, "Keep me");
  const reviewed = draftReducer(draft, { type: "reviewed", version: 4 });
  assert.equal(needsReview(reviewed, next), false);
  assert.deepEqual(reviewed.slots, draft.slots);
});

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const requestA = "01936f3a-0000-7000-8000-000000000001";
const requestB = "01936f3a-0000-7000-8000-000000000002";

function filledDraft(): Draft {
  let draft = emptyDraft(3);
  draft = pick(draft, "akane", forms).draft;
  draft = chooseSidekick(draft, "main", {
    kind: "catalog",
    formId: "choco",
  }).draft;
  draft = draftReducer(draft, { type: "text", field: "alias", value: "Mira" });
  return draftReducer(draft, {
    type: "text",
    field: "explanation",
    value: "Break first.",
  });
}

test("drafts are scoped to account and request, and store ids and text only", () => {
  const store = memoryStore();
  const proposalId = newStrategyCommandId();
  const draft = filledDraft();
  assert.ok(
    writeDraft(
      store,
      "account-a",
      { kind: "request", requestId: requestA },
      draft,
      { proposalId },
    ),
  );
  const raw = store.map.get(
    draftKey("account-a", { kind: "request", requestId: requestA }),
  )!;
  const stored = JSON.parse(raw);
  assert.deepEqual(Object.keys(stored).sort(), [
    "alias",
    "explanation",
    "name",
    "proposalId",
    "reviewedVersion",
    "savedAt",
    "sidekicks",
    "slots",
  ]);
  // Never the capability, the snapshot, the request's own text or a session.
  for (const forbidden of [
    "token",
    "snapshot",
    "forms",
    "disclosure",
    "title",
    "description",
    "session",
    "cookie",
  ])
    assert.ok(!raw.includes(`"${forbidden}"`), forbidden);
  // Another account and another request see nothing.
  assert.equal(
    readDraft(store, "account-b", { kind: "request", requestId: requestA }),
    null,
  );
  assert.equal(
    readDraft(store, "account-a", { kind: "request", requestId: requestB }),
    null,
  );
  const back = readDraft(store, "account-a", {
    kind: "request",
    requestId: requestA,
  })!;
  assert.equal(back.proposalId, proposalId);
  const restored = restoreDraft(back);
  assert.deepEqual(restored.slots, draft.slots);
  assert.deepEqual(restored.sidekicks, draft.sidekicks);
  assert.equal(restored.alias, "Mira");
  assert.equal(restored.reviewedVersion, 3);
});

test("stored drafts are validated: unreadable, foreign-shaped or old entries are removed", () => {
  const store = memoryStore();
  const scope = { kind: "request" as const, requestId: requestA };
  const key = draftKey("a", scope);
  store.setItem(key, "{not json");
  assert.equal(readDraft(store, "a", scope), null);
  store.setItem(
    key,
    JSON.stringify({ savedAt: Date.now(), token: "x".repeat(32) }),
  );
  assert.equal(readDraft(store, "a", scope), null);
  assert.equal(store.getItem(key), null);
  writeDraft(
    store,
    "a",
    scope,
    filledDraft(),
    { proposalId: newStrategyCommandId() },
    1_000,
  );
  assert.equal(readDraft(store, "a", scope, 1_000 + draftLifetimeMs + 1), null);
  assert.equal(store.getItem(key), null);
  // A blocked browser keeps nothing and throws nothing.
  assert.equal(readDraft(null, "a", scope), null);
  assert.equal(
    writeDraft(null, "a", scope, filledDraft(), {
      proposalId: newStrategyCommandId(),
    }),
    false,
  );
});

test("sign-out clears that account's drafts only (A → B → A)", () => {
  const store = memoryStore();
  const id = () => ({ proposalId: newStrategyCommandId() });
  writeDraft(
    store,
    "account-a",
    { kind: "request", requestId: requestA },
    filledDraft(),
    id(),
  );
  writeDraft(
    store,
    "account-a",
    { kind: "proposal", proposalId: requestB },
    filledDraft(),
    { ...id(), baseRevision: 2 },
  );
  writeDraft(
    store,
    "account-b",
    { kind: "request", requestId: requestA },
    filledDraft(),
    id(),
  );
  store.setItem("edenforge-collection", "{}");
  clearAccountDrafts(store, "account-a");
  assert.equal(
    readDraft(store, "account-a", { kind: "request", requestId: requestA }),
    null,
  );
  assert.equal(
    readDraft(store, "account-a", { kind: "proposal", proposalId: requestB }),
    null,
  );
  assert.ok(
    readDraft(store, "account-b", { kind: "request", requestId: requestA }),
  );
  assert.equal(store.getItem("edenforge-collection"), "{}");
  removeDraft(store, "account-b", { kind: "request", requestId: requestA });
  assert.equal(store.map.size, 1);
});

test("contributor wording covers the refusals a contributor can meet", () => {
  for (const code of [
    "snapshot-stale",
    "proposal-conflict",
    "limit-reached",
    "quota-exceeded",
    "request-closed",
    "request-unavailable",
    "not-accepting",
    "command-expired",
  ])
    assert.ok(contributorMessage(code).length > 20, code);
  assert.match(contributorMessage("limit-reached"), /3 active proposals/);
  assert.match(contributorMessage("anything-else"), /Try again/);
});
