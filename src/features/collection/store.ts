import { createStore } from "zustand/vanilla";
import { persist, type PersistStorage } from "zustand/middleware";
import { z } from "zod";
import { planEdit, type ProgressEdit, type ProgressPatch } from "./edits.ts";
import {
  type Change,
  type Collection,
  type FormProgress,
  emptyCollection,
  maxCollectionBytes,
  migrateCollection,
  pointsFor,
  progressFor,
  restoreChange,
  storageKey,
  storedStateSchema,
} from "./model.ts";

type Data = { collection: Collection };
type Status = "loading" | "ready" | "protected";
export type Replacement = "saved" | "unsaved" | "blocked";
type CollectionState = Data & {
  status: Status;
  issue: string | null;
  /** Every registration action returns the exact change it made, so it can be undone. */
  toggle: (id: string) => Change | null;
  awaken: (id: string, awakened: boolean) => Change | null;
  markOwned: (ids: string[]) => Change | null;
  update: (
    id: string,
    identityId: string,
    patch: Partial<FormProgress>,
    value: number | undefined,
  ) => Change | null;
  undo: (change: Change) => "undone" | "conflict" | "unavailable";
  replace: (collection: Collection) => Replacement;
  report: (status: Status, issue?: string) => void;
};

const envelope = z.strictObject({
  state: z.unknown(),
  version: z.number().int().nonnegative(),
});
const writeIssue =
  "Changes are available in this tab, but browser storage could not save them. Export a JSON backup before leaving.";
const persistVersion = 1;

function serialize(value: { state: Data; version?: number }) {
  const serialized = JSON.stringify(value);
  if (new TextEncoder().encode(serialized).byteLength > maxCollectionBytes)
    throw new Error("Saved collection is too large.");
  return serialized;
}

/** Reads a migration candidate without hydrating Zustand or rewriting the guest copy. */
export function readGuestCollection(
  storage: Pick<Storage, "getItem">,
): Collection {
  const raw = storage.getItem(storageKey);
  if (raw === null) return emptyCollection;
  if (new TextEncoder().encode(raw).byteLength > maxCollectionBytes)
    throw new Error("Saved collection is too large.");
  const saved = envelope.parse(JSON.parse(raw));
  return saved.version === persistVersion
    ? storedStateSchema.parse(saved.state).collection
    : migrateCollection(saved.state, saved.version).collection;
}

export function createCollectionStore(getStorage = () => window.localStorage) {
  let protectedStorage = false;
  let epoch = 0;
  let lastValue: string | null | undefined;
  const onSaveError = (failed: boolean): void => {
    const issue = failed ? writeIssue : null;
    if (store.getState().issue !== issue)
      store.getState().report("ready", issue ?? undefined);
  };
  const storage: PersistStorage<Data> = {
    getItem(name) {
      lastValue = getStorage().getItem(name);
      if (lastValue === null) return null;
      if (new TextEncoder().encode(lastValue).byteLength > maxCollectionBytes)
        throw new Error("Saved collection is too large.");
      const saved = envelope.parse(JSON.parse(lastValue));
      return { state: saved.state as Data, version: saved.version };
    },
    setItem(name, value) {
      if (protectedStorage) return;
      let failed = false;
      try {
        const serialized = serialize(value);
        if (serialized !== lastValue) {
          getStorage().setItem(name, serialized);
          lastValue = serialized;
        }
      } catch {
        failed = true;
      }
      onSaveError(failed);
    },
    removeItem(name) {
      if (!protectedStorage) getStorage().removeItem(name);
    },
  };

  /** Applies a patch and returns a Change holding the previous and new values of only the touched entries. */
  function commit(patch: ProgressPatch): Change | null {
    const { collection } = store.getState();
    const forms = { ...collection.forms };
    const points = { ...collection.points };
    const change: Change = { epoch, forms: {}, points: {} };
    for (const [id, next] of Object.entries(patch.forms ?? {})) {
      change.forms[id] = { before: progressFor(collection, id), after: next };
      if (next === undefined) delete forms[id];
      else forms[id] = next;
    }
    for (const [id, next] of Object.entries(patch.points ?? {})) {
      change.points[id] = { before: pointsFor(collection, id), after: next };
      if (next === undefined) delete points[id];
      else points[id] = next;
    }
    store.setState({ collection: { forms, points } });
    return change;
  }

  function edit(command: ProgressEdit) {
    const patch = planEdit(store.getState().collection, command);
    return patch ? commit(patch) : null;
  }

  const store = createStore<CollectionState>()(
    persist<CollectionState, [], [], Data>(
      (set, get) => ({
        collection: emptyCollection,
        status: "loading",
        issue: null,
        toggle: (id) => edit({ kind: "toggle", id }),
        awaken: (id, awakened) => edit({ kind: "awaken", id, awakened }),
        markOwned: (ids) => edit({ kind: "bulk", ids }),
        update: (id, identityId, patch, points) =>
          edit({ kind: "details", id, identityId, patch, points }),
        undo: (change) => {
          const { collection, status } = get();
          if (status === "loading" || change.epoch !== epoch)
            return "unavailable";
          const restored = restoreChange(collection, change);
          if (!restored) return "conflict";
          set({ collection: restored });
          return "undone";
        },
        replace: (collection): Replacement => {
          const data = storedStateSchema.parse({ collection });
          if (protectedStorage) {
            try {
              const browserStorage = getStorage();
              const current = browserStorage.getItem(storageKey);
              if (current !== (lastValue ?? null)) {
                set({
                  issue:
                    "The saved data changed in another tab or became readable. Reload before replacing it.",
                });
                return "blocked";
              }
              const serialized = serialize({
                state: data,
                version: persistVersion,
              });
              browserStorage.setItem(storageKey, serialized);
              lastValue = serialized;
            } catch {
              set({
                issue:
                  "Recovery could not write to browser storage. The saved data was left untouched. Export a JSON backup or try again.",
              });
              return "blocked";
            }
            protectedStorage = false;
            epoch += 1;
            set({ ...data, status: "ready", issue: null });
            return "saved";
          }
          epoch += 1;
          set(data);
          return get().issue ? "unsaved" : "saved";
        },
        report: (status, issue) => set({ status, issue: issue ?? null }),
      }),
      {
        name: storageKey,
        version: persistVersion,
        storage,
        skipHydration: true,
        partialize: ({ collection }) => ({ collection }),
        migrate: migrateCollection,
        merge: (saved, current) =>
          saved === undefined
            ? current
            : { ...current, ...storedStateSchema.parse(saved) },
        onRehydrateStorage: (state) => (_hydrated, error) => {
          if (error) {
            protectedStorage = true;
            state.report(
              "protected",
              "EdenForge could not open the saved collection and left it untouched. Import a backup or start over to recover browser storage.",
            );
          } else {
            protectedStorage = false;
            state.report("ready");
          }
        },
      },
    ),
  );

  return store;
}
