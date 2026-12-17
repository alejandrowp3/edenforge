import { isEmptyBuild, type Build } from "./build.ts";
import { formationIssues, type CharacterCatalog } from "./formation.ts";
import {
  positions,
  teamSchema,
  type Assignment,
  type Position,
  type SidekickPosition,
  type SidekickReference,
  type Team,
} from "./model.ts";

export function createTeam(id: string, name: string): Team {
  return teamSchema.parse({
    version: 1,
    id,
    name,
    slots: positions.map(() => ({ assignment: null })),
    sidekicks: { main: null, sub: null },
  });
}

export function editTeam(
  team: Team,
  details: Partial<Pick<Team, "name" | "purpose" | "strategyNotes">>,
): Team {
  return teamSchema.parse({
    ...team,
    name: details.name ?? team.name,
    purpose: Object.hasOwn(details, "purpose") ? details.purpose : team.purpose,
    strategyNotes: Object.hasOwn(details, "strategyNotes")
      ? details.strategyNotes
      : team.strategyNotes,
  });
}

/** Caller allocates IDs so the operation has no clock, randomness or storage dependency. */
export function duplicateTeam(
  team: Team,
  id: string,
  assignmentIds: ReadonlyMap<string, string>,
  name = team.name,
): Team {
  if (id === team.id) throw new Error("A copy needs a new team ID.");
  const originalIds = new Set(
    team.slots.flatMap(({ assignment }) => (assignment ? [assignment.id] : [])),
  );
  const copy = teamSchema.parse(team);
  copy.id = id;
  copy.name = name;
  for (const slot of copy.slots) {
    if (!slot.assignment) continue;
    const newId = assignmentIds.get(slot.assignment.id);
    if (!newId || originalIds.has(newId))
      throw new Error("Every copied assignment needs a new ID.");
    slot.assignment.id = newId;
  }
  return teamSchema.parse(copy);
}

// Key order must not decide whether two builds match.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : item,
  );
}

function expectAssignment(
  current: Assignment | null,
  expected: Assignment | null,
) {
  if (
    current?.id !== expected?.id ||
    current?.formId !== expected?.formId ||
    current?.notes !== expected?.notes ||
    canonical(current?.build) !== canonical(expected?.build)
  ) {
    throw new Error(
      "The slot has changed. Confirm the current assignment first.",
    );
  }
}

function setAssignment(
  team: Team,
  position: Position,
  assignment: Assignment | null,
): Team {
  const slots = [...team.slots] as Team["slots"];
  slots[position] = { ...slots[position], assignment };
  return teamSchema.parse({ ...team, slots });
}

/** Pass null to require an empty position, or confirm the exact assignment being replaced. */
export function assignCharacter(
  team: Team,
  position: Position,
  assignment: Assignment,
  expected: Assignment | null,
  catalog: CharacterCatalog,
): Team {
  expectAssignment(team.slots[position].assignment, expected);
  const next = setAssignment(team, position, assignment);
  if (
    formationIssues(next, catalog, new Set()).some(
      (issue) =>
        issue.kind === "conflict" && issue.positions.includes(position),
    )
  ) {
    throw new Error(
      "This character identity already occupies another position.",
    );
  }
  return next;
}

export function replaceStyle(
  team: Team,
  position: Position,
  expected: Assignment,
  formId: string,
  catalog: CharacterCatalog,
): Team {
  const original = catalog.get(expected.formId);
  const replacement = catalog.get(formId);
  if (
    !original ||
    !replacement ||
    original.identityId !== replacement.identityId
  ) {
    throw new Error(
      "Style replacement requires two known forms of the same identity.",
    );
  }
  return assignCharacter(
    team,
    position,
    { ...(team.slots[position].assignment ?? expected), formId },
    expected,
    catalog,
  );
}

export function removeCharacter(
  team: Team,
  position: Position,
  expected: Assignment,
): Team {
  expectAssignment(team.slots[position].assignment, expected);
  return setAssignment(team, position, null);
}

export function editAssignmentNotes(
  team: Team,
  position: Position,
  expected: Assignment,
  notes?: string,
): Team {
  expectAssignment(team.slots[position].assignment, expected);
  // Build on the slot as it is now, not on the caller's copy, so nothing the caller did not read is overwritten.
  return setAssignment(team, position, {
    ...(team.slots[position].assignment as Assignment),
    notes,
  });
}

/** Pass no build (or an empty one) to clear it. Like notes, it travels with the character. */
export function editAssignmentBuild(
  team: Team,
  position: Position,
  expected: Assignment,
  build?: Build,
): Team {
  expectAssignment(team.slots[position].assignment, expected);
  const current = team.slots[position].assignment as Assignment;
  const next: Assignment = { ...current };
  if (isEmptyBuild(build)) delete next.build;
  else next.build = build;
  return setAssignment(team, position, next);
}

export function editSlotIntent(
  team: Team,
  position: Position,
  intent?: string,
): Team {
  const slots = [...team.slots] as Team["slots"];
  slots[position] = { ...slots[position], intent };
  return teamSchema.parse({ ...team, slots });
}

export function moveCharacter(
  team: Team,
  from: Position,
  to: Position,
  method: "move" | "swap" | "reorder",
  expected: Readonly<Team["slots"]>,
): Team {
  if (from === to) return team;
  const affected =
    method === "reorder"
      ? positions.slice(Math.min(from, to), Math.max(from, to) + 1)
      : [from, to];
  for (const position of affected) {
    expectAssignment(
      team.slots[position].assignment,
      expected[position].assignment,
    );
  }
  if (!team.slots[from].assignment)
    throw new Error("The source position is empty.");
  const assignments = team.slots.map(({ assignment }) => assignment);
  if (method === "reorder") {
    const [moving] = assignments.splice(from, 1);
    assignments.splice(to, 0, moving);
  } else {
    if (method === "move" && assignments[to]) {
      throw new Error("The destination is occupied. Choose swap or reorder.");
    }
    [assignments[from], assignments[to]] = [assignments[to], assignments[from]];
  }
  const slots = team.slots.map((slot, index) => ({
    ...slot,
    assignment: assignments[index],
  }));
  return teamSchema.parse({ ...team, slots });
}

function sameReference(
  a: SidekickReference | null,
  b: SidekickReference | null,
) {
  if (a === null || b === null) return a === b;
  return a.kind === "catalog"
    ? b.kind === "catalog" && a.formId === b.formId
    : b.kind === "user-defined" && a.name === b.name && a.style === b.style;
}

/**
 * Moves the Sidekick in `from` to the other position in one revision. Both current references must match what the
 * caller saw. `move` needs an empty destination; `swap` needs an occupied one and exchanges the two. Nothing is
 * ever written partially, so no duplicate or half-moved state exists.
 */
export function moveSidekick(
  team: Team,
  from: SidekickPosition,
  expectedFrom: SidekickReference,
  expectedTo: SidekickReference | null,
  method: "move" | "swap",
): Team {
  const to: SidekickPosition = from === "main" ? "sub" : "main";
  if (
    !sameReference(team.sidekicks[from], expectedFrom) ||
    !sameReference(team.sidekicks[to], expectedTo)
  ) {
    throw new Error(
      "The Sidekick positions have changed. Confirm the current references first.",
    );
  }
  if (method === "move" && expectedTo !== null)
    throw new Error("The destination is occupied. Choose swap.");
  if (method === "swap" && expectedTo === null)
    throw new Error("The destination is empty. Choose move.");
  return teamSchema.parse({
    ...team,
    sidekicks: { [from]: expectedTo, [to]: expectedFrom },
  });
}

/** Pass null as the reference to remove the confirmed occupant. */
export function setSidekick(
  team: Team,
  position: SidekickPosition,
  reference: SidekickReference | null,
  expected: SidekickReference | null,
): Team {
  const current = team.sidekicks[position];
  const unchanged =
    current?.kind === "catalog"
      ? expected?.kind === "catalog" && current.formId === expected.formId
      : current?.kind === "user-defined"
        ? expected?.kind === "user-defined" &&
          current.name === expected.name &&
          current.style === expected.style
        : expected === null;
  if (!unchanged)
    throw new Error(
      "The Sidekick position has changed. Confirm the current reference first.",
    );
  return teamSchema.parse({
    ...team,
    sidekicks: { ...team.sidekicks, [position]: reference },
  });
}
