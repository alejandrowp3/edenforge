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
  replace: (collection: Collection) => void;
  report: (status: Status, issue?: string) => void;
};

const envelope = z.strictObject({
  state: z.unknown(),
  version: z.number().int().nonnegative(),
});
const writeIssue =
  "Changes are available in this tab, but browser storage could not save them. Export a JSON backup before leaving.";

export function createCollectionStore(getStorage = () => window.localStorage) {
  let protectedStorage = false;
  let lastValue: string | null = null;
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
      const serialized = JSON.stringify(value);
      if (serialized === lastValue) return;
      let failed = false;
      try {
        if (
          new TextEncoder().encode(serialized).byteLength > maxCollectionBytes
        )
          throw new Error("Saved collection is too large.");
        getStorage().setItem(name, serialized);
        lastValue = serialized;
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
      (set) => ({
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
        replace: (collection) => set({ collection }),
        report: (status, issue) => set({ status, issue: issue ?? null }),
      }),
      {
        name: storageKey,
        version: 1,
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
              "The saved collection could not be opened. EdenForge left it untouched. Changes in this tab can be exported as JSON.",
            );
          } else {
            state.report("ready");
          }
        },
      },
    ),
  );

  return store;
}
