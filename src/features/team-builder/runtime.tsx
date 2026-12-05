"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useStore } from "zustand";
import { useAccountSession } from "../account/account";
import { readGuestCollection } from "../collection/store";
import { storageKey } from "../collection/model";
import type { CollectionAvailability } from "./composition";
import { createGuestTeamStore } from "./store";

export type GuestTeamStore = ReturnType<typeof createGuestTeamStore>;
type State = ReturnType<GuestTeamStore["getState"]>;
export type TeamResult = Awaited<ReturnType<State["create"]>>;

export function explainResult(result: TeamResult) {
  return result.status === "stale"
    ? "This team changed in another tab or window. The latest version is shown. Review it, then try again."
    : (result.message ?? "The change could not be saved.");
}
const StoreContext = createContext<GuestTeamStore | null>(null);

/** One guest store per workspace. It mounts the cross-tab listener and reads browser storage after mount. */
export function GuestTeamsProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createGuestTeamStore());
  useEffect(() => {
    const stop = store.getState().listen();
    store.getState().hydrate();
    return stop;
  }, [store]);
  return (
    <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
  );
}

export function useTeamStoreApi() {
  const store = useContext(StoreContext);
  if (!store) throw new Error("Missing guest team store.");
  return store;
}

export function useTeamStore<T>(selector: (state: State) => T): T {
  return useStore(useTeamStoreApi(), selector);
}

const never = () => () => {};
/** Writes need Web Locks to serialise tabs. Without them guest teams stay readable but read-only. */
export const useCanWrite = () =>
  useSyncExternalStore(
    never,
    () => Boolean(navigator.locks),
    () => false,
  );

function subscribeCollection(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) notify();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

function collectionRaw(): string | null | undefined {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return undefined;
  }
}

/**
 * Ownership comes from the Guest collection on this device, read without hydrating or writing it.
 * Signed-in sessions, loading, corrupt or inaccessible data are "unavailable": never an invented empty collection.
 */
export function useCollectionSource(): CollectionAvailability {
  const { session } = useAccountSession();
  const raw = useSyncExternalStore(
    subscribeCollection,
    collectionRaw,
    () => undefined,
  );
  const guest = session.state === "guest";
  return useMemo<CollectionAvailability>(() => {
    if (!guest || raw === undefined) return { status: "unavailable" };
    try {
      return {
        status: "available",
        collection: readGuestCollection({ getItem: () => raw }),
      };
    } catch {
      return { status: "unavailable" };
    }
  }, [guest, raw]);
}
