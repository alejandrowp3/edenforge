import { createStore } from "zustand/vanilla";
import { persist, type PersistStorage } from "zustand/middleware";
import { z } from "zod";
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
  function commit(patch: {
    forms?: Record<string, FormProgress | undefined>;
    points?: Record<string, number | undefined>;
  }): Change | null {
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

  const store = createStore<CollectionState>()(
    persist<CollectionState, [], [], Data>(
      (set, get) => ({
        collection: emptyCollection,
        status: "loading",
        issue: null,
        toggle: (id) => {
          const { collection } = get();
          const previous = progressFor(collection, id);
          let next: FormProgress | undefined;
          if (
            previous?.owned &&
            previous.rarity === undefined &&
            previous.stellar === undefined
          ) {
            next = undefined;
          } else {
            next = { ...previous, owned: !previous?.owned };
          }
          return commit({ forms: { [id]: next } });
        },
        awaken: (id, awakened) => {
          const { collection } = get();
          const previous = progressFor(collection, id);
          // One atomic change: awakening an unowned form also registers it; clearing only removes the awakening.
          const { stellar: _removed, ...rest } = previous ?? { owned: false };
          void _removed;
          const next: FormProgress = awakened
            ? { ...rest, owned: true, stellar: true }
            : { ...rest, owned: previous?.owned ?? false };
          return commit({ forms: { [id]: next } });
        },
        markOwned: (ids) => {
          const { collection } = get();
          const forms: Record<string, FormProgress | undefined> = {};
          for (const id of ids) {
            const previous = progressFor(collection, id);
            if (!previous?.owned) forms[id] = { ...previous, owned: true };
          }
          return Object.keys(forms).length ? commit({ forms }) : null;
        },
        update: (id, identityId, patch, value) => {
          const { collection } = get();
          const previous = progressFor(collection, id);
          if (!previous?.owned) return null;
          return commit({
            forms: { [id]: { ...previous, ...patch } },
            points: { [identityId]: value },
          });
        },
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
