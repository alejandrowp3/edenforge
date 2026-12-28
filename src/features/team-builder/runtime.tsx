"use client";

import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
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
export type TeamResult = Awaited<ReturnType<State["create"]>>;

export function explainResult(result: TeamResult) {
  // Cloud conflicts carry their own wording; guest conflicts can only come from another tab or window.
  if (result.status === "stale")
    return result.message?.includes("another device")
      ? `${result.message.split(" Review ")[0]} The latest version is shown. Review it, then try again.`
      : "This team changed in another tab or window. The latest version is shown. Review it, then try again.";
  return result.message ?? "The change could not be saved.";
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
  const source = useMemo<CollectionAvailability>(
    () =>
      account !== null && cloud.collection && !cloud.failed
        ? { status: "available", collection: cloud.collection }
        : guest,
    [account, cloud.collection, cloud.failed, guest],
  );
  return { source, session, cloud };
}

/**
 * Reads the Cloud collection once when something needs the recorded points, as pressing "Load ownership" does. The
 * state says why the points are not there: `read` when the collection is known and simply has none.
 */
export function useRecordedPoints(): {
  state: "read" | "loading" | "paused" | "failed";
  retry?: () => void;
} {
  const { source, session, cloud } = useCollectionSource();
  const unread =
    session.state === "signed-in" &&
    session.cloud &&
    source.status !== "available";
  const ask = unread && !cloud.failed && cloud.fetchStatus === "idle";
  const load = useEffectEvent(() => cloud.load());
  useEffect(() => {
    if (ask) load();
  }, [ask]);
  if (!unread) return { state: "read" };
  if (cloud.failed)
    // With an older copy at hand the Collection is the one that checks it again.
    return cloud.collection
      ? { state: "failed" }
      : { state: "failed", retry: cloud.load };
  return { state: cloud.fetchStatus === "paused" ? "paused" : "loading" };
}
