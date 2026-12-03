import { createStore } from "zustand/vanilla";
import { persist, type PersistStorage } from "zustand/middleware";
import { z } from "zod";
import {
  type Collection,
  type FormProgress,
  emptyCollection,
  maxCollectionBytes,
  migrateCollection,
  progressFor,
  storageKey,
  storedStateSchema,
} from "./model.ts";

type Data = { collection: Collection };
type Status = "loading" | "ready" | "protected";
export type Replacement = "saved" | "unsaved" | "blocked";
type CollectionState = Data & {
  status: Status;
  issue: string | null;
  toggle: (id: string) => void;
  update: (
    id: string,
    identityId: string,
    patch: Partial<FormProgress>,
    value: number | undefined,
  ) => void;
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

  const store = createStore<CollectionState>()(
    persist<CollectionState, [], [], Data>(
      (set, get) => ({
        collection: emptyCollection,
        status: "loading",
        issue: null,
        toggle: (id) =>
          set(({ collection }) => {
            const previous = progressFor(collection, id);
            const forms = { ...collection.forms };
            if (
              previous?.owned &&
              previous.rarity === undefined &&
              previous.stellar === undefined
            ) {
              delete forms[id];
            } else {
              forms[id] = { ...previous, owned: !previous?.owned };
            }
            return { collection: { ...collection, forms } };
          }),
        update: (id, identityId, patch, value) =>
          set(({ collection }) => {
            const previous = progressFor(collection, id);
            if (!previous?.owned) return { collection };
            const points = { ...collection.points };
            if (value === undefined) delete points[identityId];
            else points[identityId] = value;
            return {
              collection: {
                points,
                forms: { ...collection.forms, [id]: { ...previous, ...patch } },
              },
            };
          }),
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
            set({ ...data, status: "ready", issue: null });
            return "saved";
          }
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
