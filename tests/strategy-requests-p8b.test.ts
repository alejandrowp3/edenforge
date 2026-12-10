import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { catalogSchema, type Form } from "../src/features/catalog/schema.ts";
import {
  buildEnvelope,
  draftFromEnvelope,
  draftReducer,
  emptyDraft,
  guidanceAffected,
  pick,
  type Draft,
} from "../src/features/strategy-requests/builder/draft.ts";
import { actorOptions } from "../src/features/strategy-requests/builder/present.ts";
import {
  draftKey,
  readDraft,
  restoreDraft,
  writeDraft,
} from "../src/features/strategy-requests/builder/storage.ts";
import { newStrategyCommandId } from "../src/features/strategy-requests/api.ts";
import type { Phase } from "../src/features/strategy-requests/guidance/operations.ts";
import {
  setVideoNote,
  videoEditorValidity,
} from "../src/features/strategy-requests/guidance/video-operations.ts";

const catalog = catalogSchema.parse(
  JSON.parse(readFileSync("public/data/characters.v1.json", "utf8")),
);
const forms = new Map<string, Form>(catalog.forms.map((f) => [f.id, f]));
const ids = [
  ...new Map(catalog.forms.map((f) => [f.identityId, f.id] as const)).values(),
];
const [a, b, c, d] = ids as [string, string, string, string];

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

const at = (draft: Draft, position: number) =>
  draftReducer(draft, { type: "select", position: position as never });
const put = (draft: Draft, position: number, formId: string) =>
  pick(at(draft, position), formId, forms).draft;
const remove = (draft: Draft, position: number) =>
  draftReducer(draft, { type: "remove", position: position as never });

/** Slots 0–2 filled, alias set: sendable. */
function team(): Draft {
  let draft = emptyDraft(1);
  draft = put(draft, 0, a);
  draft = put(draft, 1, b);
  draft = put(draft, 2, c);
  return draftReducer(draft, { type: "text", field: "alias", value: "Mira" });
}

const guidance = (phases: Phase[]) => ({ type: "guidance", phases }) as const;
const twoSteps: Phase[] = [
  {
    title: "Open",
    steps: [
      { text: "Break the barrier.", actors: [0], turn: 1 },
      { text: "Buff.", actors: [1] },
    ],
  },
];
const video = { id: "dQw4w9WgXcQ" };

test("guidance and videos are edited through the reducer and sent normalized", () => {
  let draft = draftReducer(team(), guidance(twoSteps));
  draft = draftReducer(draft, { type: "videos", videos: [video] });
  const built = buildEnvelope(draft);
  assert.ok(built.ok);
  assert.deepEqual(built.envelope.guidance, { phases: twoSteps });
  assert.deepEqual(built.envelope.videos, [video]);

  // An empty step is dropped; a phase left with no title and no step means no guidance.
  const empty = draftReducer(
    team(),
    guidance([{ steps: [{}] }, { title: "  ", steps: [] }]),
  );
  const quick = buildEnvelope(
    draftReducer(empty, { type: "videos", videos: [] }),
  );
  assert.ok(quick.ok);
  assert.equal("guidance" in quick.envelope, false);
  assert.equal("videos" in quick.envelope, false);
});

test("invalid guidance or videos are named, so the builder shows them beside the editor", () => {
  const tooMany: Phase[] = Array.from({ length: 7 }, (_, i) => ({
    title: `Phase ${i + 1}`,
    steps: [],
  }));
  const g = buildEnvelope(draftReducer(team(), guidance(tooMany)));
  assert.deepEqual(g, { ok: false, problem: "invalid-guidance" });
  const v = buildEnvelope(
    draftReducer(team(), {
      type: "videos",
      videos: ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"].map(
        (id) => ({ id }),
      ),
    }),
  );
  assert.deepEqual(v, { ok: false, problem: "invalid-videos" });
});

test("gate A: guidance written now needs no review; a referenced slot change marks steps without remapping", () => {
  let draft = draftReducer(team(), guidance(twoSteps));
  assert.deepEqual(guidanceAffected(draft), []);

  // Replacing the character in slot 1 marks step 2 only, and keeps its slot.
  draft = put(draft, 1, d);
  const affected = guidanceAffected(draft);
  assert.deepEqual(
    affected.map((x) => [x.number, x.slots]),
    [[1, [1]]],
  );
  assert.deepEqual(draft.kept.guidance?.phases[0]?.steps[1]?.actors, [1]);

  // Acknowledging clears it; a further change to a referenced slot invalidates it.
  draft = draftReducer(draft, { type: "guidance-reviewed" });
  assert.deepEqual(guidanceAffected(draft), []);
  draft = remove(draft, 0);
  assert.deepEqual(
    guidanceAffected(draft).map((x) => [x.number, x.slots]),
    [[0, [0]]],
  );
  // Emptied, not unknown: the step still refers to slot 0.
  assert.deepEqual(draft.kept.guidance?.phases[0]?.steps[0]?.actors, [0]);
  // Restoring the reviewed character clears the mark by itself.
  draft = put(draft, 0, a);
  assert.deepEqual(guidanceAffected(draft), []);
});

test("gate A: unreferenced slots never block, and a move marks both referenced ends", () => {
  let draft = draftReducer(team(), guidance(twoSteps));
  draft = put(draft, 4, d);
  draft = put(draft, 2, d === c ? a : d);
  assert.deepEqual(
    guidanceAffected(draft),
    [],
    "slots 2 and 4 are not referenced",
  );

  // Move a from slot 0 to slot 1 (remove, then pick): steps on both slots change.
  draft = remove(draft, 0);
  draft = put(draft, 1, a);
  assert.deepEqual(
    guidanceAffected(draft)
      .map((x) => x.number)
      .sort(),
    [0, 1],
  );
});

test("gate A: a slot newly referenced by an edit is taken as written for the current formation", () => {
  let draft = draftReducer(team(), guidance(twoSteps));
  draft = put(draft, 1, d);
  assert.equal(guidanceAffected(draft).length, 1);
  // Editing step 1's text does not acknowledge step 2.
  draft = draftReducer(
    draft,
    guidance([
      {
        ...twoSteps[0]!,
        steps: [
          { ...twoSteps[0]!.steps[0]!, text: "Changed" },
          twoSteps[0]!.steps[1]!,
        ],
      },
    ]),
  );
  assert.equal(guidanceAffected(draft).length, 1);
  // A step that newly names slot 2 is written for whoever is there now.
  draft = draftReducer(
    draft,
    guidance([
      {
        ...twoSteps[0]!,
        steps: [...draft.kept.guidance!.phases[0]!.steps, { actors: [2] }],
      },
    ]),
  );
  assert.deepEqual(
    guidanceAffected(draft).map((x) => x.number),
    [1],
  );
});

test("an edited proposal's guidance is reviewed against the saved formation", () => {
  const saved = buildEnvelope(draftReducer(team(), guidance(twoSteps)));
  assert.ok(saved.ok);
  let draft = draftFromEnvelope(saved.envelope, "Mira", 1);
  assert.deepEqual(guidanceAffected(draft), []);
  draft = put(draft, 0, d);
  assert.equal(guidanceAffected(draft).length, 1);
});

test("stored drafts round-trip guidance, videos and the review point, and nothing transient", () => {
  const store = memoryStore();
  const proposalId = newStrategyCommandId();
  const scope = { kind: "request", requestId: "r1" } as const;
  let draft = draftReducer(
    team(),
    guidance([{ steps: [{}, ...twoSteps[0]!.steps] }]),
  );
  draft = draftReducer(draft, {
    type: "videos",
    videos: [{ ...video, start: 90 }],
  });
  draft = put(draft, 1, d);
  assert.ok(writeDraft(store, "acc", scope, draft, { proposalId }));
  const raw = JSON.parse(store.map.get(draftKey("acc", scope))!);
  assert.deepEqual(Object.keys(raw).sort(), [
    "alias",
    "explanation",
    "guidance",
    "guidanceBase",
    "name",
    "proposalId",
    "reviewedVersion",
    "savedAt",
    "sidekicks",
    "slots",
    "videos",
  ]);
  const back = restoreDraft(readDraft(store, "acc", scope)!);
  // The empty step is kept while editing; the pending review survives a reload.
  assert.deepEqual(back.kept.guidance, draft.kept.guidance);
  assert.deepEqual(back.kept.videos, draft.kept.videos);
  assert.deepEqual(
    guidanceAffected(back).map((x) => x.number),
    guidanceAffected(draft).map((x) => x.number),
  );
  assert.equal(guidanceAffected(back).length, 1);
});

test("one malformed optional field is dropped alone; a P7 entry still restores", () => {
  const store = memoryStore();
  const scope = { kind: "request", requestId: "r1" } as const;
  const key = draftKey("acc", scope);
  const draft = draftReducer(team(), guidance(twoSteps));
  writeDraft(store, "acc", scope, draft, {
    proposalId: newStrategyCommandId(),
  });
  const good = JSON.parse(store.map.get(key)!);

  store.map.set(key, JSON.stringify({ ...good, videos: [{ id: "<script>" }] }));
  const noVideos = readDraft(store, "acc", scope)!;
  assert.equal(noVideos.videos, undefined);
  assert.deepEqual(noVideos.guidance, good.guidance);

  store.map.set(
    key,
    JSON.stringify({
      ...good,
      guidance: { phases: [{ steps: [{ actors: [9] }] }] },
    }),
  );
  const noGuidance = readDraft(store, "acc", scope)!;
  assert.equal(noGuidance.guidance, undefined);
  assert.equal(noGuidance.alias, "Mira");

  store.map.set(key, JSON.stringify({ ...good, guidanceBase: ["x"] }));
  assert.equal(readDraft(store, "acc", scope)!.guidanceBase, undefined);

  // A P7 entry: no optional fields at all.
  const { guidance: _g, videos: _v, guidanceBase: _b, ...p7 } = good;
  void _g;
  void _v;
  void _b;
  store.map.set(key, JSON.stringify(p7));
  const old = readDraft(store, "acc", scope)!;
  assert.equal(old.alias, "Mira");
  assert.equal(restoreDraft(old).kept.guidance, undefined);
});

test("without a stored review point, restore re-reviews conservatively", () => {
  const draft = draftReducer(team(), guidance(twoSteps));
  const store = memoryStore();
  const scope = { kind: "request", requestId: "r1" } as const;
  writeDraft(store, "acc", scope, draft, {
    proposalId: newStrategyCommandId(),
  });
  const stored = readDraft(store, "acc", scope)!;
  delete stored.guidanceBase;
  // New proposal: nothing was reviewed, so every referenced filled slot asks.
  assert.equal(guidanceAffected(restoreDraft(stored)).length, 2);
  // Edit: the local guidance survived without its review point, so it is not trusted either (F40-1).
  const saved = buildEnvelope(draft);
  assert.ok(saved.ok);
  const server = draftFromEnvelope(saved.envelope, "Mira", 1);
  assert.equal(guidanceAffected(restoreDraft(stored, server)).length, 2);
});

test("the actor list marks empty slots, keeps unknown forms filled and names known ones", () => {
  const options = actorOptions([a, null, "fixture-unknown"], forms, catalog);
  assert.equal(options[0]?.name, forms.get(a)?.name);
  assert.deepEqual(options[1], { slot: 1, empty: true });
  assert.deepEqual(options[2], { slot: 2 });
});

test("video validity counts only typed text the list does not hold", () => {
  assert.deepEqual(videoEditorValidity([video], { [video.id]: true }, ""), {
    valid: false,
    invalidStarts: [1],
    pendingLink: false,
  });
  assert.equal(videoEditorValidity([video], {}, "  ").valid, true);
  assert.equal(
    videoEditorValidity([], {}, "https://youtu.be/x").pendingLink,
    true,
  );
});

/* ---------------------------------------------------------------- R1 F40-1: the review point belongs to its guidance */
function storedFor(draft: Draft, extra: Record<string, unknown> = {}) {
  const store = memoryStore();
  const scope = { kind: "proposal", proposalId: "p" } as const;
  writeDraft(store, "acc", scope, draft, {
    proposalId: newStrategyCommandId(),
    baseRevision: 1,
  });
  const key = draftKey("acc", scope);
  store.map.set(
    key,
    JSON.stringify({ ...JSON.parse(store.map.get(key)!), ...extra }),
  );
  return readDraft(store, "acc", scope)!;
}

test("F40-1: a discarded local guidance never borrows the local review point for the server's guidance", () => {
  // The server proposal: guidance written for a in slot 0.
  const saved = buildEnvelope(draftReducer(team(), guidance(twoSteps)));
  assert.ok(saved.ok);
  const server = draftFromEnvelope(saved.envelope, "Mira", 1);
  // Locally: a replaced by d, guidance revised and reviewed against d.
  let local = put(server, 0, d);
  local = draftReducer(
    local,
    guidance([{ steps: [{ text: "For d", actors: [0] }] }]),
  );
  local = draftReducer(local, { type: "guidance-reviewed" });
  assert.deepEqual(guidanceAffected(local), []);
  // The local guidance is malformed on disk; formation and review point are valid.
  const stored = storedFor(local, { guidance: { phases: "broken" } });
  assert.equal(stored.guidance, undefined);
  assert.ok(stored.guidanceBase);
  const restored = restoreDraft(stored, server);
  assert.deepEqual(
    restored.kept.guidance,
    server.kept.guidance,
    "falls back to the server's guidance",
  );
  assert.deepEqual(
    guidanceAffected(restored).map((x) => [x.number, x.slots]),
    [[0, [0]]],
    "the step written for a asks for review now that d is there",
  );
  assert.deepEqual(
    restored.kept.guidance?.phases[0]?.steps[0]?.actors,
    [0],
    "no actor is rewritten",
  );
  // Acknowledging allows the send.
  const acknowledged = draftReducer(restored, { type: "guidance-reviewed" });
  assert.deepEqual(guidanceAffected(acknowledged), []);
  assert.ok(buildEnvelope(acknowledged).ok);
});

test("F40-1: authored guidance without its review point asks for review on every referenced slot", () => {
  const saved = buildEnvelope(draftReducer(team(), guidance(twoSteps)));
  assert.ok(saved.ok);
  const server = draftFromEnvelope(saved.envelope, "Mira", 1);
  let local = draftReducer(
    server,
    guidance([
      {
        steps: [
          { text: "Local", actors: [0] },
          { text: "Gone", actors: [5] },
        ],
      },
    ]),
  );
  // The review point is malformed (or missing): it cannot be trusted.
  for (const extra of [
    { guidanceBase: ["not a stable id!"] },
    { guidanceBase: undefined },
  ]) {
    const restored = restoreDraft(storedFor(local, extra), server);
    assert.equal(restored.kept.guidance?.phases[0]?.steps[0]?.text, "Local");
    assert.deepEqual(
      guidanceAffected(restored).map((x) => x.number),
      [0, 1],
      "filled and empty referenced slots both ask",
    );
  }
  // Valid guidance with its own review point restores as it was.
  local = draftReducer(local, { type: "guidance-reviewed" });
  assert.deepEqual(
    guidanceAffected(restoreDraft(storedFor(local), server)),
    [],
  );
});

test("F40-1: an intentionally cleared strategy stays cleared", () => {
  const saved = buildEnvelope(draftReducer(team(), guidance(twoSteps)));
  assert.ok(saved.ok);
  const server = draftFromEnvelope(saved.envelope, "Mira", 1);
  const cleared = draftReducer(server, guidance([]));
  const restored = restoreDraft(storedFor(cleared), server);
  assert.deepEqual(restored.kept.guidance, { phases: [] });
  const built = buildEnvelope(restored);
  assert.ok(built.ok && !("guidance" in built.envelope));
});

/* ---------------------------------------------------------------- R2 F40-4: a partial write is not a complete one */
const scopeP = { kind: "proposal", proposalId: "p" } as const;
const identityP = () => ({
  proposalId: newStrategyCommandId(),
  baseRevision: 1,
});

test("F40-4: valid guidance and videos are stored completely", () => {
  const store = memoryStore();
  let draft = draftReducer(team(), guidance(twoSteps));
  draft = draftReducer(draft, {
    type: "videos",
    videos: [{ id: "dQw4w9WgXcQ", note: "Watch", start: 30 }],
  });
  assert.equal(writeDraft(store, "acc", scopeP, draft, identityP()), true);
  const read = readDraft(store, "acc", scopeP)!;
  assert.equal(read.videos?.[0]?.note, "Watch");
  assert.equal(read.guidance?.phases.length, 1);
});

test("F40-4: a video note the editor accepts but the schema rejects is not reported as kept", () => {
  const store = memoryStore();
  let draft = draftReducer(team(), guidance(twoSteps));
  // Reachable through the editor: setVideoNote keeps pasted control characters.
  const videos = setVideoNote([{ id: "dQw4w9WgXcQ" }], 0, "bad\u0001note");
  assert.equal(videos[0]?.note, "bad\u0001note");
  draft = draftReducer(draft, { type: "videos", videos });
  assert.equal(
    writeDraft(store, "acc", scopeP, draft, identityP()),
    false,
    "not a complete write",
  );
  // Unrelated valid content is still recoverable.
  const read = readDraft(store, "acc", scopeP)!;
  assert.ok(read, "the rest of the draft was written");
  assert.equal(read.videos, undefined);
  assert.equal(
    read.guidance?.phases[0]?.steps[0]?.text,
    twoSteps[0]!.steps[0]!.text,
  );
  assert.equal(read.alias, draft.alias);
});

test("F40-4: an unknown review point is not authored content and stays conservative", () => {
  const store = memoryStore();
  const saved = buildEnvelope(draftReducer(team(), guidance(twoSteps)));
  assert.ok(saved.ok);
  const server = draftFromEnvelope(saved.envelope, "Mira", 1);
  const local = draftReducer(
    server,
    guidance([{ steps: [{ text: "Local", actors: [0] }] }]),
  );
  const unknown = restoreDraft(
    storedFor(local, { guidanceBase: undefined }),
    server,
  );
  assert.equal(
    writeDraft(store, "acc", scopeP, unknown, identityP()),
    true,
    "dropping the unknown base is a complete write",
  );
  const again = restoreDraft(readDraft(store, "acc", scopeP)!, server);
  assert.deepEqual(
    guidanceAffected(again).map((x) => x.number),
    [0],
    "still asks for review",
  );
});

test("F40-4: explicitly cleared guidance and videos stay cleared", () => {
  const store = memoryStore();
  let draft = draftReducer(team(), guidance([]));
  draft = draftReducer(draft, { type: "videos", videos: [] });
  assert.equal(writeDraft(store, "acc", scopeP, draft, identityP()), true);
  const read = readDraft(store, "acc", scopeP)!;
  assert.deepEqual(read.guidance, { phases: [] });
  assert.deepEqual(read.videos, []);
});
