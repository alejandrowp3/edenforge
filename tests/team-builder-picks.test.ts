import assert from "node:assert/strict";
import { test } from "node:test";
import { formSchema } from "../src/features/catalog/schema.ts";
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
  inverseEdit,
  moveChoices,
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
