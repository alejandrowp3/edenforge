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
import { useConfirmedCloudOwnership } from "../collection/cloud-query";
import { readGuestCollection } from "../collection/store";
import { storageKey } from "../collection/model";
import type { CollectionAvailability } from "./composition";
import { createGuestTeamStore } from "./store";

export type GuestTeamStore = ReturnType<typeof createGuestTeamStore>;
type State = ReturnType<GuestTeamStore["getState"]>;
export { explainResult, type TeamResult } from "./result";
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

/** Read the Guest collection without hydrating or writing it. */
function useGuestCollection(guest: boolean): CollectionAvailability {
  const raw = useSyncExternalStore(
    subscribeCollection,
    collectionRaw,
    () => undefined,
  );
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

export function useCollectionSource() {
  const { session } = useAccountSession();
  const guest = useGuestCollection(session.state === "guest");
  const account =
    session.state === "signed-in" && session.cloud ? session.account.id : null;
  const cloud = useConfirmedCloudOwnership(account);
  const source = useMemo<CollectionAvailability>(() => {
    if (account === null) return guest;
    if (cloud.collection && !cloud.failed)
      return { status: "available", collection: cloud.collection };
    return {
      status: "unavailable",
      loading: !cloud.failed && cloud.fetchStatus !== "paused",
    };
  }, [account, cloud.collection, cloud.failed, cloud.fetchStatus, guest]);
  return { source, session, cloud };
}

/** Why recorded points are not there: `read` when the collection is known and simply has none. */
export function useRecordedPoints(): {
  state: "read" | "loading" | "paused" | "failed";
  retry?: () => Promise<void>;
  retrying?: boolean;
} {
  const { source, session, cloud } = useCollectionSource();
  if (
    session.state !== "signed-in" ||
    !session.cloud ||
    source.status === "available"
  )
    return { state: "read" };
  if (cloud.failed)
    // With an older copy at hand the Collection is the one that checks it again.
    return cloud.collection
      ? { state: "failed" }
      : {
          state: "failed",
          retry: cloud.retry,
          retrying: cloud.fetchStatus === "fetching",
        };
  return { state: cloud.fetchStatus === "paused" ? "paused" : "loading" };
}
