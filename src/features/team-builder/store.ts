import { createStore } from "zustand/vanilla";
import { copyPublicTeam } from "../team-sharing/copy.ts";
import type { PublicTeam } from "../team-sharing/projection.ts";
import {
  applyGuestTeamEdit,
  decodeGuestTeamLibrary,
  encodeGuestTeamLibrary,
  guestTeamStorageKey,
  maxGuestTeams,
  type GuestTeamEdit,
  type GuestTeamLibrary,
  type TeamVersion,
} from "./library.ts";
import type { Team } from "./model.ts";
import { createTeam, duplicateTeam } from "./operations.ts";

type GuestStorage = Pick<Storage, "getItem" | "setItem">;
type Changes = (refresh: () => void) => () => void;
type Outcome =
  "saved" | "stale" | "unavailable" | "invalid" | "storage-error" | "capacity";
/** What one edit committed: the exact revision it produced and the team before and after it. */
type Committed = { version: TeamVersion; before: Team; after: Team };
type Result = {
  status: Outcome;
  message?: string;
  committed?: Committed;
  /** The team `create` made, so the caller can open its picker. */
  createdId?: string;
  /** The team an import created, so the caller can open it. */
  importedId?: string;
  /** Why a shared team could not be fetched inside the lock, so the caller can tell a closed link from a failure. */
  cause?: unknown;
};
class CapacityError extends Error {}
type Recovery = { kind: "start-over" } | { kind: "restore"; backup: string };
type Lock = (write: () => Result | Promise<Result>) => Promise<Result>;

type GuestTeamState = {
  library: GuestTeamLibrary | null;
  status: "loading" | "ready" | "protected" | "unavailable";
  issue: string | null;
  recovery: { token: number; raw: string } | null;
  hydrate: () => void;
  listen: () => () => void;
  create: (name: string) => Promise<Result>;
  duplicate: (expected: TeamVersion, name?: string) => Promise<Result>;
  edit: (expected: TeamVersion, edit: GuestTeamEdit) => Promise<Result>;
  /** Adds an independent copy of a shared team and selects it. Never touches an existing team. */
  importShared: (fetchFresh: () => Promise<PublicTeam>) => Promise<Result>;
  delete: (expected: TeamVersion) => Promise<Result>;
  select: (libraryId: string, teamId: string) => Promise<Result>;
  recover: (token: number, recovery: Recovery) => Promise<Result>;
};

function browserChanges(refresh: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === guestTeamStorageKey || event.key === null) refresh();
  }
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

async function browserLock(
  write: () => Result | Promise<Result>,
): Promise<Result> {
  if (!navigator.locks) {
    return {
      status: "unavailable",
      message:
        "This browser cannot coordinate safe guest team writes across tabs.",
    };
  }
  return navigator.locks.request(guestTeamStorageKey, write);
}

type Options = {
  getStorage?: () => GuestStorage;
  listenForChanges?: Changes;
  withLock?: Lock;
  makeId?: () => string;
};

/** The only persistence boundary is this browser's guest-team key. */
export function createGuestTeamStore({
  getStorage = () => window.localStorage,
  listenForChanges = browserChanges,
  withLock = browserLock,
  makeId = () => crypto.randomUUID(),
}: Options = {}) {
  let recoverySequence = 0;
  const emptyLibrary = (): GuestTeamLibrary => ({
    id: makeId(),
    teams: [],
    selectedId: null,
  });

  function failure(status: Exclude<Outcome, "saved">, message: string): Result {
    store.setState({ issue: message });
    return { status, message };
  }

  function read(): {
    storage: GuestStorage;
    library: GuestTeamLibrary | null;
  } | null {
    let storage: GuestStorage;
    let raw: string | null;
    try {
      storage = getStorage();
      raw = storage.getItem(guestTeamStorageKey);
    } catch {
      store.setState({
        status: "unavailable",
        recovery: null,
        issue:
          "Browser storage could not be read. Retry before editing guest teams.",
      });
      return null;
    }
    let library: GuestTeamLibrary | null = null;
    if (raw !== null) {
      try {
        library = decodeGuestTeamLibrary(raw);
      } catch {
        const previous = store.getState().recovery;
        store.setState({
          status: "protected",
          recovery:
            previous?.raw === raw
              ? previous
              : { token: ++recoverySequence, raw },
          issue:
            "Saved guest teams could not be opened. Keep a copy of the original before explicitly restoring a backup or starting over.",
        });
        return null;
      }
    }
    store.setState({ library, status: "ready", recovery: null, issue: null });
    return { storage, library };
  }

  function write(storage: GuestStorage, library: GuestTeamLibrary): Result {
    let raw: string;
    try {
      raw = encodeGuestTeamLibrary(library);
    } catch {
      return failure(
        "invalid",
        "The change exceeds the guest library limits or contains invalid team data.",
      );
    }
    try {
      storage.setItem(guestTeamStorageKey, raw);
    } catch {
      return failure(
        "storage-error",
        "Browser storage could not save the change. The last saved guest teams were kept.",
      );
    }
    store.setState({ library, status: "ready", recovery: null, issue: null });
    return { status: "saved" };
  }

  async function locked(
    change: () => Result | Promise<Result>,
  ): Promise<Result> {
    try {
      const result = await withLock(change);
      if (result.status === "unavailable" && result.message) {
        store.setState({ issue: result.message });
      }
      return result;
    } catch {
      return failure(
        "storage-error",
        "Browser storage could not coordinate this change. Try again.",
      );
    }
  }

  function update(
    change: (library: GuestTeamLibrary | null) => GuestTeamLibrary | null,
  ) {
    if (store.getState().status === "loading") {
      return Promise.resolve(
        failure(
          "unavailable",
          "Open the saved guest team library before editing.",
        ),
      );
    }
    return locked(() => {
      const saved = read();
      if (!saved) return { status: "unavailable" };
      let next: GuestTeamLibrary | null;
      try {
        next = change(saved.library);
      } catch (error) {
        if (error instanceof CapacityError)
          return failure("capacity", error.message);
        return failure(
          "invalid",
          error instanceof Error
            ? error.message
            : "The team change is invalid.",
        );
      }
      if (!next)
        return failure(
          "stale",
          "This guest team has changed. Review the latest version first.",
        );
      if (next === saved.library) return { status: "saved" };
      return write(saved.storage, next);
    });
  }

  function changeTeam(
    expected: TeamVersion,
    change: (library: GuestTeamLibrary, index: number) => GuestTeamLibrary,
  ) {
    return update((library) => {
      if (library?.id !== expected.libraryId) return null;
      const index = library.teams.findIndex(
        ({ team, revision }) =>
          team.id === expected.teamId && revision === expected.revision,
      );
      return index === -1 ? null : change(library, index);
    });
  }

  const store = createStore<GuestTeamState>()(() => ({
    library: null,
    status: "loading",
    issue: null,
    recovery: null,
    hydrate: () => {
      read();
    },
    listen: () =>
      listenForChanges(() => {
        read();
      }),
    create: async (name) => {
      let createdId: string | undefined;
      const result = await update((saved) => {
        const library = saved ?? emptyLibrary();
        const team = createTeam(makeId(), name);
        createdId = team.id;
        return {
          ...library,
          teams: [...library.teams, { team, revision: 1 }],
          selectedId: team.id,
        };
      });
      return result.status === "saved" ? { ...result, createdId } : result;
    },
    duplicate: (expected, name) =>
      changeTeam(expected, (library, index) => {
        const source = library.teams[index].team;
        const ids = new Map<string, string>();
        for (const { assignment } of source.slots) {
          if (assignment) ids.set(assignment.id, makeId());
        }
        const team = duplicateTeam(source, makeId(), ids, name);
        return {
          ...library,
          teams: [...library.teams, { team, revision: 1 }],
          selectedId: team.id,
        };
      }),
    importShared: async (fetchFresh) => {
      if (store.getState().status === "loading")
        return failure(
          "unavailable",
          "Open the saved guest team library before editing.",
        );
      return locked(async () => {
        // The link is checked once the lock is held, immediately before the local write. A copy that is
        // written stays valid if the link is revoked afterwards; the two are not atomic.
        let projection: PublicTeam;
        try {
          projection = await fetchFresh();
        } catch (cause) {
          return { status: "unavailable", cause };
        }
        const saved = read();
        if (!saved) return { status: "unavailable" };
        const library = saved.library ?? emptyLibrary();
        if (library.teams.length >= maxGuestTeams)
          return failure(
            "capacity",
            "This device holds up to 50 teams. Delete a team before adding another.",
          );
        let team: Team;
        try {
          team = copyPublicTeam(projection, makeId);
        } catch {
          return failure("invalid", "This shared team can't be copied.");
        }
        const result = write(saved.storage, {
          ...library,
          teams: [...library.teams, { team, revision: 1 }],
          selectedId: team.id,
        });
        return result.status === "saved"
          ? { ...result, importedId: team.id }
          : result;
      });
    },
    edit: async (expected, edit) => {
      let committed: Committed | undefined;
      const result = await changeTeam(expected, (library, index) => {
        committed = undefined;
        const { team, revision } = library.teams[index];
        const updated = applyGuestTeamEdit(team, edit, makeId);
        if (JSON.stringify(updated) === JSON.stringify(team)) return library;
        const teams = [...library.teams];
        teams[index] = { team: updated, revision: revision + 1 };
        committed = {
          version: {
            libraryId: library.id,
            teamId: team.id,
            revision: revision + 1,
          },
          before: team,
          after: updated,
        };
        return { ...library, teams };
      });
      // Only a write that reached storage reports what it committed; a no-op reports nothing.
      return result.status === "saved" && committed
        ? { ...result, committed }
        : result;
    },
    delete: (expected) =>
      changeTeam(expected, (library, index) => {
        const teams = library.teams.filter((_, position) => position !== index);
        const selectedId =
          library.selectedId === expected.teamId
            ? ((teams[index] ?? teams[index - 1])?.team.id ?? null)
            : library.selectedId;
        return { ...library, teams, selectedId };
      }),
    select: (libraryId, teamId) =>
      update((library) => {
        if (
          library?.id !== libraryId ||
          !library.teams.some(({ team }) => team.id === teamId)
        )
          return null;
        return library.selectedId === teamId
          ? library
          : { ...library, selectedId: teamId };
      }),
    recover: (token, recovery) =>
      locked(() => {
        const confirmed = store.getState().recovery;
        if (confirmed?.token !== token)
          return failure("stale", "Review the current recovery data first.");
        read();
        if (store.getState().status === "unavailable") {
          return failure(
            "storage-error",
            "Recovery could not read browser storage. Try again before replacing saved teams.",
          );
        }
        if (store.getState().recovery?.token !== token) {
          return failure(
            "stale",
            "Saved data changed. Review it before recovering the library.",
          );
        }
        let library: GuestTeamLibrary;
        try {
          library =
            recovery.kind === "start-over"
              ? emptyLibrary()
              : { ...decodeGuestTeamLibrary(recovery.backup), id: makeId() };
        } catch {
          return failure("invalid", "Choose a valid guest team backup.");
        }
        try {
          return write(getStorage(), library);
        } catch {
          return failure(
            "storage-error",
            "Recovery could not open browser storage. The original was kept.",
          );
        }
      }),
  }));

  return store;
}
