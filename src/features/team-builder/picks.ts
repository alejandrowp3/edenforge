import { isEmptyBuild } from "./build.ts";
import type { CharacterCatalog } from "./formation.ts";
import {
  positions,
  type Assignment,
  type Position,
  type SidekickPosition,
  type Team,
} from "./model.ts";
import type { GuestTeamEdit } from "./library.ts";

export const positionLabels = [
  "Front 1",
  "Front 2",
  "Front 3",
  "Front 4",
  "Reserve 1",
  "Reserve 2",
] as const;
export const positionNumerals = ["I", "II", "III", "IV", "V", "VI"] as const;
export const sidekickLabels: Record<SidekickPosition, string> = {
  main: "Main Sidekick",
  sub: "Sub Sidekick",
};

/**
 * What choosing an exact form for a position means, decided only from the stored team and the catalog.
 * The domain operations enforce the same rules again when the edit is applied.
 */
export type PickOutcome =
  | { kind: "unknown-form" }
  | { kind: "same-form" }
  | { kind: "place" }
  | { kind: "replace"; occupant: Assignment }
  /** Another style of the character already in this position: keeps the assignment and its note. */
  | { kind: "style-replace"; occupant: Assignment }
  /** The exact form is already in another position: offer to move it here instead of duplicating it. */
  | { kind: "move-existing"; from: Position; method: "move" | "swap" }
  /** Another style of an ordinary identity in a different position: blocked, only a replacement is offered. */
  | { kind: "identity-conflict"; at: Position; existing: Assignment }
  /** Another style of an Alter in a different position: the game rule is unverified, so warn. */
  | {
      kind: "alter-style";
      at: Position;
      existing: Assignment;
      targetOccupant: Assignment | null;
    };

export function classifyPick(
  team: Team,
  target: Position,
  formId: string,
  catalog: CharacterCatalog,
): PickOutcome {
  const form = catalog.get(formId);
  if (!form) return { kind: "unknown-form" };
  const occupant = team.slots[target].assignment;

  for (const position of positions) {
    if (team.slots[position].assignment?.formId !== formId) continue;
    return position === target
      ? { kind: "same-form" }
      : {
          kind: "move-existing",
          from: position,
          method: occupant ? "swap" : "move",
        };
  }

  const sameIdentity = (position: Position) => {
    const assignment = team.slots[position].assignment;
    return assignment &&
      catalog.get(assignment.formId)?.identityId === form.identityId
      ? assignment
      : null;
  };
  if (occupant && sameIdentity(target))
    return { kind: "style-replace", occupant };
  for (const position of positions) {
    const existing = sameIdentity(position);
    if (!existing) continue;
    return form.style.startsWith("AC")
      ? {
          kind: "alter-style",
          at: position,
          existing,
          targetOccupant: occupant,
        }
      : { kind: "identity-conflict", at: position, existing };
  }
  return occupant ? { kind: "replace", occupant } : { kind: "place" };
}

/** The edit for outcomes that apply directly, without asking the player anything. */
export function editForPick(
  team: Team,
  target: Position,
  formId: string,
  outcome: PickOutcome,
  catalog: CharacterCatalog,
): GuestTeamEdit | null {
  switch (outcome.kind) {
    case "place":
      return { kind: "assign", args: [target, { formId }, null, catalog] };
    case "replace":
      return {
        kind: "assign",
        args: [target, { formId }, outcome.occupant, catalog],
      };
    case "style-replace":
      return {
        kind: "style",
        args: [target, outcome.occupant, formId, catalog],
      };
    case "move-existing":
      return {
        kind: "move",
        args: [outcome.from, target, outcome.method, team.slots],
      };
    default:
      return null;
  }
}

/**
 * Where the picker goes after filling `from`: the next empty frontline position, wrapping from IV to I, or the other
 * reserve. Null when that row has no empty position left.
 */
export function nextEmptySeat(team: Team, from: Position): Position | null {
  const row: Position[] =
    from < 4
      ? [1, 2, 3].map((step) => ((from + step) % 4) as Position)
      : [from === 4 ? 5 : 4];
  return row.find((position) => !team.slots[position].assignment) ?? null;
}

/** The first empty position of the team, frontline first, or null when all six are filled. */
export function firstEmptySeat(team: Team): Position | null {
  return positions.find((position) => !team.slots[position].assignment) ?? null;
}

/**
 * What the player wrote or equipped that goes away with this assignment, in words, or null when there is nothing.
 * Replacing asks first for either one, even where Undo could bring it back.
 */
export function lostOnReplace(
  assignment: Omit<Assignment, "id">,
): string | null {
  const equipment = !isEmptyBuild(assignment.build);
  if (assignment.notes)
    return equipment ? "character note and equipment" : "character note";
  return equipment ? "equipment" : null;
}

/**
 * The part of that loss that Undo cannot bring back, or null when Undo is exact. On this device it always is. The
 * Cloud command that puts a character back takes a form of this catalog and a note, but no equipment.
 */
export function lostDespiteUndo(
  assignment: Omit<Assignment, "id">,
  catalog: CharacterCatalog,
  cloud: boolean,
): string | null {
  if (!cloud) return null;
  return lostOnReplace(
    catalog.has(assignment.formId)
      ? { ...assignment, notes: undefined }
      : assignment,
  );
}

export type MoveChoice = { to: Position; method: "move" | "swap" };

/** Every other position with the operation that gets the assignment there. */
export function moveChoices(team: Team, from: Position): MoveChoice[] {
  return positions
    .filter((position) => position !== from)
    .map((to) => ({
      to,
      method: team.slots[to].assignment ? "swap" : "move",
    }));
}

/**
 * The edit that exactly reverses a saved edit, or null when it has no safe inverse. A character that comes back brings
 * everything recorded for it, under a new assignment ID; see `lostDespiteUndo` for what Cloud teams leave out.
 * It is applied with the revision the edit produced, so any later change (including one from another tab) refuses it.
 */
export function inverseEdit(
  edit: GuestTeamEdit,
  before: Team,
  after: Team,
  catalog: CharacterCatalog,
): GuestTeamEdit | null {
  const previous = (position: Position) => before.slots[position].assignment;
  const current = (position: Position) => after.slots[position].assignment;
  switch (edit.kind) {
    case "assign":
    case "style": {
      const position = edit.args[0];
      const now = current(position);
      const old = previous(position);
      if (!now) return null;
      if (!old) return { kind: "remove", args: [position, now] };
      return edit.kind === "style"
        ? { kind: "style", args: [position, now, old.formId, catalog] }
        : { kind: "assign", args: [position, old, now, catalog] };
    }
    case "remove": {
      const [position] = edit.args;
      const old = previous(position);
      return old && !current(position)
        ? { kind: "assign", args: [position, old, null, catalog] }
        : null;
    }
    case "move": {
      const [from, to, method] = edit.args;
      return { kind: "move", args: [to, from, method, after.slots] };
    }
    default:
      return null;
  }
}
