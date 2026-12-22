import assert from "node:assert/strict";
import { isRepeat } from "../src/features/team-builder/double-click.ts";
import { test } from "node:test";
import { formSchema } from "../src/features/catalog/schema.ts";
import type { Build } from "../src/features/team-builder/build.ts";
import { teamCommandSchema } from "../src/features/team-builder/cloud-contract.ts";
import {
  applyGuestTeamEdit,
  type GuestTeamEdit,
} from "../src/features/team-builder/library.ts";
import type { Team } from "../src/features/team-builder/model.ts";
import {
  assignCharacter,
  createTeam,
  editSlotIntent,
} from "../src/features/team-builder/operations.ts";
import {
  classifyPick,
  editForPick,
  firstEmptySeat,
  inverseEdit,
  lostDespiteUndo,
  lostOnReplace,
  moveChoices,
  nextEmptySeat,
} from "../src/features/team-builder/picks.ts";
import {
  classifySidekickPick,
  listedSidekicks,
  sidekickById,
  sidekickCandidates,
  sidekickIds,
  sidekickName,
  sidekickStatus,
} from "../src/features/team-builder/sidekicks.ts";

const forms = [
  ["toova", "toova", "NS"],
  ["toova-as", "toova", "AS"],
  ["toova-es", "toova", "ES"],
  ["toova-ac", "toova-ac", "AC"],
  ["toova-ac-as", "toova-ac", "AC AS"],
  ["iphi", "iphi", "NS"],
].map(([id, identityId, style]) =>
  formSchema.parse({
    id,
    identityId,
    style,
    name: "Toova",
    sourceId: id,
    elements: ["fire"],
  }),
);
const catalog = new Map(forms.map((form) => [form.id, form]));
let counter = 0;
const makeId = () => `assignment-${++counter}`;
const apply = (team: Team, edit: GuestTeamEdit) =>
  applyGuestTeamEdit(team, edit, makeId);
const place = (team: Team, position: 0 | 1 | 2 | 3 | 4 | 5, formId: string) => {
  const outcome = classifyPick(team, position, formId, catalog);
  const edit = editForPick(team, position, formId, outcome, catalog);
  assert.ok(edit, `${formId} should apply directly (${outcome.kind})`);
  return apply(team, edit);
};
const empty = () => createTeam("team-a", "Plan");

test("picking classifies every approved rule from the stored team", () => {
  let team = place(empty(), 3, "toova-es");
  assert.deepEqual(classifyPick(team, 3, "toova-es", catalog), {
    kind: "same-form",
  });
  assert.equal(
    classifyPick(team, 0, "toova-es", catalog).kind,
    "move-existing",
  );
  assert.equal(
    (classifyPick(team, 0, "toova-es", catalog) as { method: string }).method,
    "move",
  );
  // Another ordinary style of the same identity in a different position is blocked.
  const conflict = classifyPick(team, 0, "toova", catalog);
  assert.equal(conflict.kind, "identity-conflict");
  assert.equal(conflict.kind === "identity-conflict" && conflict.at, 3);
  assert.equal(editForPick(team, 0, "toova", conflict, catalog), null);
  // The same position is an explicit style replacement.
  assert.equal(
    classifyPick(team, 3, "toova-as", catalog).kind,
    "style-replace",
  );
  // An Alter identity beside its original is allowed.
  assert.equal(classifyPick(team, 0, "toova-ac", catalog).kind, "place");
  team = place(team, 0, "toova-ac");
  // Two forms of the same Alter are an unverified combination: warn, never block.
  assert.equal(
    classifyPick(team, 1, "toova-ac-as", catalog).kind,
    "alter-style",
  );
  team = place(team, 1, "iphi");
  assert.equal(
    classifyPick(team, 1, "toova-as", catalog).kind,
    "identity-conflict",
  );
  assert.equal(classifyPick(team, 0, "iphi", catalog).kind, "move-existing");
  assert.equal(
    (classifyPick(team, 0, "iphi", catalog) as { method: string }).method,
    "swap",
  );
  assert.equal(classifyPick(team, 2, "missing", catalog).kind, "unknown-form");
  assert.equal(classifyPick(team, 2, "iphi", catalog).kind, "move-existing");
});

test("style replacement keeps the assignment note and an occupied position asks to be replaced", () => {
  let team = place(empty(), 2, "toova-es");
  const noted = team.slots[2].assignment!;
  team = apply(team, { kind: "notes", args: [2, noted, "Open with Zone"] });
  const outcome = classifyPick(team, 2, "toova-as", catalog);
  assert.equal(outcome.kind, "style-replace");
  team = apply(team, editForPick(team, 2, "toova-as", outcome, catalog)!);
  assert.equal(team.slots[2].assignment?.formId, "toova-as");
  assert.equal(team.slots[2].assignment?.notes, "Open with Zone");
  assert.equal(team.slots[2].assignment?.id, noted.id);

  const replace = classifyPick(team, 2, "iphi", catalog);
  assert.equal(replace.kind, "replace");
  team = apply(team, editForPick(team, 2, "iphi", replace, catalog)!);
  assert.equal(team.slots[2].assignment?.notes, undefined);
});

test("the picker moves to the next empty position of the same row", () => {
  let team = empty();
  assert.equal(firstEmptySeat(team), 0);
  team = place(team, 0, "toova");
  assert.equal(nextEmptySeat(team, 0), 1);
  // Starting in the middle wraps from IV to the first gap.
  team = place(team, 3, "iphi");
  assert.equal(nextEmptySeat(team, 3), 1);
  team = place(team, 1, "toova-ac");
  assert.equal(nextEmptySeat(team, 1), 2);
  const full = {
    ...team,
    slots: team.slots.map((slot, index) =>
      index === 2
        ? { ...slot, assignment: { id: "x", formId: "other" } }
        : slot,
    ) as Team["slots"],
  };
  // A full frontline never spills into the optional reserves by itself.
  assert.equal(nextEmptySeat(full, 2), null);
  assert.equal(firstEmptySeat(full), 4);
  assert.equal(nextEmptySeat(full, 4), 5);
  assert.equal(nextEmptySeat(full, 5), 4);
  // Moving a character out of II leaves II as the next position to fill.
  const moved = apply(team, { kind: "move", args: [1, 2, "move", team.slots] });
  assert.equal(nextEmptySeat(moved, 2), 1);
});

test("replacing asks first only when a note or equipment would be lost", () => {
  const assignment = { id: "a", formId: "iphi" };
  assert.equal(lostOnReplace(assignment), null);
  assert.equal(lostOnReplace({ ...assignment, build: {} }), null);
  assert.equal(
    lostOnReplace({ ...assignment, notes: "Opens" }),
    "character note",
  );
  const build = { weapon: { kind: "user-defined" as const, name: "Blade" } };
  assert.equal(lostOnReplace({ ...assignment, build }), "equipment");
  assert.equal(
    lostOnReplace({ ...assignment, notes: "Opens", build }),
    "character note and equipment",
  );
  // Without either, Undo restores exactly who was there.
  const team = place(empty(), 1, "iphi");
  const outcome = classifyPick(team, 1, "toova", catalog);
  const edit = editForPick(team, 1, "toova", outcome, catalog)!;
  const replaced = apply(team, edit);
  const undone = apply(replaced, inverseEdit(edit, team, replaced, catalog)!);
  assert.equal(undone.slots[1].assignment?.formId, "iphi");
  assert.equal(undone.slots[1].assignment?.notes, undefined);
});

const equipped: Build = {
  weapon: { kind: "user-defined", name: "Blade" },
  armor: [{ kind: "user-defined", name: "Ring" }],
  grastas: [{ kind: "user-defined", name: "Pain", note: "Two of these" }],
};

test("Undo after Remove and after Replace brings back the character, its note and its equipment", () => {
  let team = editSlotIntent(place(empty(), 1, "iphi"), 1, "Opens");
  team = apply(team, {
    kind: "notes",
    args: [1, team.slots[1].assignment!, "Goes first"],
  });
  team = apply(team, {
    kind: "build",
    args: [1, team.slots[1].assignment!, equipped],
  });
  const original = team.slots[1].assignment!;
  assert.deepEqual(original.build, equipped);
  const outcome = classifyPick(team, 1, "toova", catalog);
  const changes: GuestTeamEdit[] = [
    { kind: "remove", args: [1, original] },
    editForPick(team, 1, "toova", outcome, catalog)!,
  ];
  for (const edit of changes) {
    const after = apply(team, edit);
    assert.equal(after.slots[1].assignment?.build, undefined);
    const undone = apply(after, inverseEdit(edit, team, after, catalog)!);
    // Only the assignment ID is new.
    const id = undone.slots[1].assignment!.id;
    assert.deepEqual(undone.slots[1], {
      intent: "Opens",
      assignment: { ...original, id },
    });
  }
});

test("what Undo cannot bring back is named first: nothing on this device, equipment in a Cloud team", () => {
  const plain = { id: "a", formId: "iphi", notes: "Opens" };
  const full = { ...plain, build: equipped };
  assert.equal(lostDespiteUndo(full, catalog, false), null);
  assert.equal(lostDespiteUndo(plain, catalog, true), null);
  assert.equal(lostDespiteUndo({ ...plain, build: {} }, catalog, true), null);
  assert.equal(lostDespiteUndo(full, catalog, true), "equipment");
  // Cloud cannot put back a form that has left the catalog at all.
  assert.equal(
    lostDespiteUndo({ ...full, formId: "gone" }, catalog, true),
    "character note and equipment",
  );
  assert.equal(
    lostDespiteUndo({ ...full, formId: "gone" }, catalog, false),
    null,
  );
  // The reason. Once the Cloud contract accepts equipment here, this fails and the question can go.
  const assign = (extra: object) =>
    teamCommandSchema.safeParse({
      generation: "10000000-0000-4000-8000-000000000001",
      commandId: "019b0000-0000-7000-8000-000000000001",
      operation: {
        kind: "edit",
        teamId: "20000000-0000-4000-8000-000000000001",
        revision: 1,
        edit: {
          kind: "assign",
          position: 1,
          formId: "iphi",
          expected: null,
          ...extra,
        },
      },
    }).success;
  assert.equal(assign({ notes: "Opens" }), true);
  assert.equal(assign({ build: equipped }), false);
});

test("inverse edits restore intent-bound positions and refuse a changed team", () => {
  let team = editSlotIntent(
    place(place(empty(), 0, "iphi"), 4, "toova"),
    4,
    "Swap-in",
  );
  const original = team;
  const reorder: GuestTeamEdit = {
    kind: "move",
    args: [0, 4, "reorder", team.slots],
  };
  const reordered = apply(team, reorder);
  assert.equal(reordered.slots[4].assignment?.formId, "iphi");
  assert.equal(reordered.slots[4].intent, "Swap-in");
  const undo = inverseEdit(reorder, team, reordered, catalog)!;
  assert.deepEqual(apply(reordered, undo).slots, original.slots);

  const swap: GuestTeamEdit = {
    kind: "move",
    args: [0, 4, "swap", team.slots],
  };
  const swapped = apply(team, swap);
  assert.deepEqual(
    apply(swapped, inverseEdit(swap, team, swapped, catalog)!).slots,
    original.slots,
  );

  const first = team.slots[0].assignment!;
  const remove: GuestTeamEdit = { kind: "remove", args: [0, first] };
  const removed = apply(team, remove);
  const restore = inverseEdit(remove, team, removed, catalog)!;
  const restored = apply(removed, restore);
  assert.equal(restored.slots[0].assignment?.formId, "iphi");
  // A later change to the position makes the inverse fail instead of overwriting it.
  const changed = place(removed, 0, "toova-ac");
  assert.throws(() => apply(changed, restore), /changed|occupies|slot/i);

  const style: GuestTeamEdit = {
    kind: "style",
    args: [4, team.slots[4].assignment!, "toova-as", catalog],
  };
  const styled = apply(team, style);
  assert.equal(
    apply(styled, inverseEdit(style, team, styled, catalog)!).slots[4]
      .assignment?.formId,
    "toova",
  );
  assert.equal(
    inverseEdit({ kind: "intent", args: [0, "x"] }, team, team, catalog),
    null,
  );
  team = original;
  assert.deepEqual(
    moveChoices(team, 0).map(({ to, method }) => `${to}:${method}`),
    ["1:move", "2:move", "3:move", "4:swap", "5:move"],
  );
});

test("Sidekick candidates stay candidates and the two positions follow the approved rules", () => {
  assert.equal(sidekickCandidates.length, 29);
  assert.equal(sidekickIds.size, 29);
  // The old Iridian entry still resolves for saved teams, but pickers offer the three variants instead.
  assert.equal(listedSidekicks().length, 28);
  assert.ok(!listedSidekicks().some((candidate) => candidate.id === "iridian"));
  assert.ok(
    listedSidekicks("iridian").some((candidate) => candidate.id === "iridian"),
  );
  assert.deepEqual(sidekickById.get("iridian")?.replacedBy, [
    "iridian-attack",
    "iridian-defense",
    "iridian-heal",
  ]);
  assert.equal(
    sidekickStatus({ kind: "catalog", formId: "choco" }),
    "Historical",
  );
  assert.match(
    sidekickStatus({ kind: "catalog", formId: "kumos" }),
    /^Sidekick$/,
  );
  assert.equal(
    sidekickStatus({ kind: "user-defined", name: "Event Sidekick" }),
    "Custom name · this team only",
  );
  assert.equal(
    sidekickName({ kind: "catalog", formId: "kumos-as" }),
    "Kumos · Another Style",
  );
  const kumos = { kind: "catalog", formId: "kumos" } as const;
  const kumosAs = { kind: "catalog", formId: "kumos-as" } as const;
  const empty = createTeam("team-a", "Plan");
  assert.equal(classifySidekickPick(empty, "main", kumos).kind, "set");
  const withMain = apply(empty, {
    kind: "sidekick",
    args: ["main", kumos, null],
  });
  assert.equal(classifySidekickPick(withMain, "main", kumos).kind, "same");
  assert.equal(classifySidekickPick(withMain, "sub", kumos).kind, "move");
  assert.equal(
    classifySidekickPick(withMain, "sub", kumosAs).kind,
    "both-styles",
  );
  assert.equal(
    classifySidekickPick(withMain, "sub", { kind: "catalog", formId: "tetra" })
      .kind,
    "set",
  );
  assert.equal(
    classifySidekickPick(withMain, "sub", {
      kind: "user-defined",
      name: "Kumos",
    }).kind,
    "set",
  );
});

test("assignCharacter still rejects what the picker blocks", () => {
  const team = place(empty(), 3, "toova-es");
  assert.throws(
    () => assignCharacter(team, 0, { id: "x", formId: "toova" }, null, catalog),
    /identity/i,
  );
});

test("an Undo cannot overwrite a change saved by another tab", async () => {
  const { createGuestTeamStore } =
    await import("../src/features/team-builder/store.ts");
  const { selectedGuestTeam, teamVersion } =
    await import("../src/features/team-builder/library.ts");
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, raw: string) => void data.set(key, raw),
  };
  let queue: Promise<unknown> = Promise.resolve();
  let sequence = 0;
  const tab = () =>
    createGuestTeamStore({
      getStorage: () => storage,
      makeId: () => `id-${++sequence}`,
      listenForChanges: () => () => {},
      withLock: (write) => {
        const pending = queue.then(write);
        queue = pending.catch(() => undefined);
        return pending;
      },
    }).getState;
  const first = tab();
  first().hydrate();
  await first().create("Plan");
  const read = (state: typeof first) => {
    const library = state().library!;
    const entry = selectedGuestTeam(library)!;
    return { library, entry, version: teamVersion(library, entry) };
  };
  const { version } = read(first);
  const placed = await first().edit(version, {
    kind: "assign",
    args: [0, { formId: "iphi" }, null, catalog],
  });
  assert.equal(placed.status, "saved");
  const before = read(first);
  const removeEdit: GuestTeamEdit = {
    kind: "remove",
    args: [0, before.entry.team.slots[0].assignment!],
  };
  assert.equal(
    (await first().edit(before.version, removeEdit)).status,
    "saved",
  );
  const afterRemove = read(first);
  const undo = inverseEdit(
    removeEdit,
    before.entry.team,
    afterRemove.entry.team,
    catalog,
  )!;
  const undoVersion = afterRemove.version;
  // Another tab changes the same team before Undo is used.
  const second = tab();
  second().hydrate();
  assert.equal(
    (
      await second().edit(read(second).version, {
        kind: "intent",
        args: [1, "Changed elsewhere"],
      })
    ).status,
    "saved",
  );
  const refused = await first().edit(undoVersion, undo);
  assert.equal(refused.status, "stale");
  const stored = read(second).entry.team;
  assert.equal(stored.slots[0].assignment, null);
  assert.equal(stored.slots[1].intent, "Changed elsewhere");
});

test("only a second click on the same spot, soon after one that moved the editor on, is ignored", () => {
  const first = { x: 300, y: 400, at: 1000 };
  const again = (at: number, x = 300, y = 400) => ({ x, y, at });
  assert.equal(isRepeat(again(1150), first, 1030), true);
  assert.equal(isRepeat(again(1480, 320, 385), first, 1030), true);
  // Pressed while a slow page was still drawing the step.
  assert.equal(isRepeat(again(1150), first, 1900), true);
  assert.equal(isRepeat(again(1550), first, 1030), false);
  assert.equal(isRepeat(again(1150, 300, 520), first, 1030), false);
  // A slow save, or a choice made with Enter: the step is recent and the click before it is not.
  assert.equal(isRepeat(again(2400), first, 2200), false);
  // Nothing has moved since the first click, or there was none.
  assert.equal(isRepeat(again(1150), first, 900), false);
  assert.equal(isRepeat(again(1150), null, 1030), false);
});
