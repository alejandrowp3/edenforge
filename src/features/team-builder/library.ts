import { z } from "zod";
import { stableId } from "../catalog/schema.ts";
import type { CharacterCatalog } from "./formation.ts";
import { teamSchema, type Assignment, type Position } from "./model.ts";
import {
  assignCharacter,
  editAssignmentNotes,
  editAssignmentBuild,
  editSlotIntent,
  editTeam,
  moveCharacter,
  removeCharacter,
  replaceStyle,
  moveSidekick,
  setSidekick,
} from "./operations.ts";

export const guestTeamStorageKey = "edenforge-guest-teams";
export const maxGuestTeams = 50;
export const maxGuestTeamBytes = 512_000;

const librarySchema = z
  .strictObject({
    id: stableId,
    selectedId: stableId.nullable(),
    teams: z
      .array(
        z.strictObject({
          revision: z.number().int().min(1),
          team: teamSchema,
        }),
      )
      .max(maxGuestTeams),
  })
  .superRefine(({ teams }, ctx) => {
    const ids = new Set<string>();
    for (const [index, { team }] of teams.entries()) {
      if (ids.has(team.id)) {
        ctx.addIssue({
          code: "custom",
          message: "Duplicate team ID.",
          path: ["teams", index, "team", "id"],
        });
      }
      ids.add(team.id);
    }
  });

const guestEnvelope = z.strictObject({
  version: z.literal(1),
  library: librarySchema,
});

export type GuestTeamLibrary = z.infer<typeof librarySchema>;
export type GuestTeamEntry = GuestTeamLibrary["teams"][number];
export type TeamVersion = {
  libraryId: string;
  teamId: string;
  revision: number;
};

function checkSize(raw: string) {
  if (
    raw.length > maxGuestTeamBytes ||
    new TextEncoder().encode(raw).byteLength > maxGuestTeamBytes
  ) {
    throw new Error("The guest team library exceeds its storage limit.");
  }
}

export function decodeGuestTeamLibrary(raw: string): GuestTeamLibrary {
  checkSize(raw);
  const { library } = guestEnvelope.parse(JSON.parse(raw));
  if (!library.teams.some(({ team }) => team.id === library.selectedId)) {
    library.selectedId = library.teams[0]?.team.id ?? null;
  }
  return library;
}

export function encodeGuestTeamLibrary(library: GuestTeamLibrary): string {
  const raw = JSON.stringify(guestEnvelope.parse({ version: 1, library }));
  checkSize(raw);
  return raw;
}

/** Read-only boundary for a future explicit migration. Throws if the saved data needs recovery. */
export function readGuestTeamLibrary(
  storage: Pick<Storage, "getItem">,
): GuestTeamLibrary | null {
  const raw = storage.getItem(guestTeamStorageKey);
  return raw === null ? null : decodeGuestTeamLibrary(raw);
}

export function selectedGuestTeam(
  library: GuestTeamLibrary | null,
): GuestTeamEntry | undefined {
  return library?.teams.find(({ team }) => team.id === library.selectedId);
}

export const noPurpose = "No purpose";
/** The purposes the list of teams can be filtered by. With only one there is nothing to choose, and no filters. */
export function teamPurposes(teams: readonly GuestTeamEntry[]): string[] {
  const purposes = new Set(teams.map(({ team }) => team.purpose ?? noPurpose));
  return [...purposes].sort((a, b) => a.localeCompare(b, "en"));
}

/** A name no team in the library uses yet, so a player can start choosing characters and name the team later. */
export function provisionalTeamName(teams: readonly GuestTeamEntry[]): string {
  const names = new Set(
    teams.map(({ team }) => team.name.trim().toLocaleLowerCase("en")),
  );
  let number = teams.length + 1;
  while (names.has(`team ${number}`)) number += 1;
  return `Team ${number}`;
}

export function teamVersion(
  library: GuestTeamLibrary,
  entry: GuestTeamEntry,
): TeamVersion {
  return {
    libraryId: library.id,
    teamId: entry.team.id,
    revision: entry.revision,
  };
}

const edits = {
  details: editTeam,
  style: replaceStyle,
  remove: removeCharacter,
  notes: editAssignmentNotes,
  build: editAssignmentBuild,
  intent: editSlotIntent,
  move: moveCharacter,
  sidekick: setSidekick,
  moveSidekick,
};

type EditArguments<F> = F extends (team: never, ...args: infer Args) => unknown
  ? Args
  : never;
export type GuestTeamEdit =
  | {
      [K in keyof typeof edits]: {
        kind: K;
        args: EditArguments<(typeof edits)[K]>;
      };
    }[keyof typeof edits]
  | {
      kind: "assign";
      args: [
        position: Position,
        assignment: Omit<Assignment, "id">,
        expected: Assignment | null,
        catalog: CharacterCatalog,
      ];
    };

export function applyGuestTeamEdit(
  team: GuestTeamEntry["team"],
  edit: GuestTeamEdit,
  makeId: () => string,
) {
  switch (edit.kind) {
    case "details":
      return edits.details(team, ...edit.args);
    case "assign": {
      const [position, assignment, expected, catalog] = edit.args;
      return assignCharacter(
        team,
        position,
        { ...assignment, id: makeId() },
        expected,
        catalog,
      );
    }
    case "style":
      return edits.style(team, ...edit.args);
    case "remove":
      return edits.remove(team, ...edit.args);
    case "notes":
      return edits.notes(team, ...edit.args);
    case "build":
      return edits.build(team, ...edit.args);
    case "intent":
      return edits.intent(team, ...edit.args);
    case "move":
      return edits.move(team, ...edit.args);
    case "sidekick":
      return edits.sidekick(team, ...edit.args);
    case "moveSidekick":
      return edits.moveSidekick(team, ...edit.args);
  }
}
