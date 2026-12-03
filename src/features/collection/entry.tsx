"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import { useQuery } from "@tanstack/react-query";
import { Link2Off, RefreshCw } from "lucide-react";
import { catalogQuery, type CatalogReference } from "../catalog/query";
import type { Catalog } from "../catalog/schema";
import { createCollectionStore } from "./store";
import { decodeShare } from "./share";
import { storageKey, type Collection } from "./model";
import { CollectionScreen, Credits } from "./screen";

function subscribeHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener("popstate", callback);
  return () => {
    window.removeEventListener("hashchange", callback);
    window.removeEventListener("popstate", callback);
  };
}
const getSnapshot = () =>
  window.location.hash.startsWith("#collection") ? window.location.hash : "";
const getServerSnapshot = () => null;

export function CollectionEntry({
  reference,
}: {
  reference: CatalogReference;
}) {
  const fragment = useSyncExternalStore(
    subscribeHash,
    getSnapshot,
    getServerSnapshot,
  );
  const query = useQuery(catalogQuery(reference));
  if (query.isError) {
    return (
      <>
        <div className="placeholder" role="alert">
          <RefreshCw aria-hidden="true" />
          <h1>Character catalog unavailable</h1>
          <p>Check your connection and try again.</p>
          <div className="actions">
            <button
              className="button primary"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
            >
              Retry
            </button>
            <button className="button" onClick={() => window.location.reload()}>
              Reload page
            </button>
          </div>
        </div>
        <Credits />
      </>
    );
  }
  if (!query.data || fragment === null)
    return <Loading message="Loading the character catalog…" />;
  return fragment ? (
    <SharedCollection key={fragment} catalog={query.data} fragment={fragment} />
  ) : (
    <PersonalCollection catalog={query.data} />
  );
}

function Loading({ message }: { message: string }) {
  return (
    <div className="placeholder loading" role="status">
      <h1>Character Collection</h1>
      <p>{message}</p>
      <div className="loading-track" />
    </div>
  );
}

function PersonalCollection({ catalog }: { catalog: Catalog }) {
  const [store] = useState(createCollectionStore);
  const status = useStore(store, (state) => state.status);
  const issue = useStore(store, (state) => state.issue);
  const collection = useStore(store, (state) => state.collection);
  const toggle = useStore(store, (state) => state.toggle);
  const update = useStore(store, (state) => state.update);
  const replace = useStore(store, (state) => state.replace);
  useEffect(() => {
    void store.persist.rehydrate();
    function onStorage(event: StorageEvent) {
      if (
        event.key === storageKey &&
        event.newValue !== null &&
        store.getState().status === "ready"
      ) {
        void store.persist.rehydrate();
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store]);

  if (status === "loading")
    return <Loading message="Restoring your collection…" />;
  return (
    <CollectionScreen
      catalog={catalog}
      collection={collection}
      issue={issue}
      recoveryRequired={status === "protected"}
      toggle={toggle}
      update={update}
      replace={replace}
    />
  );
}

function SharedCollection({
  catalog,
  fragment,
}: {
  catalog: Catalog;
  fragment: string;
}) {
  const [snapshot, setSnapshot] = useState<Collection | string | null>(null);
  useEffect(() => {
    let active = true;
    decodeShare(fragment).then(
      (collection) => {
        if (active) setSnapshot(collection);
      },
      (error: Error) => {
        if (active) setSnapshot(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [fragment]);
  if (snapshot === null)
    return <Loading message="Opening the shared collection…" />;
  if (typeof snapshot === "string")
    return (
      <div className="placeholder" role="alert">
        <Link2Off aria-hidden="true" />
        <h1>Collection link unavailable</h1>
        <p>{snapshot}</p>
        <a className="button primary" href="#roster">
          Open my collection
        </a>
      </div>
    );
  return <CollectionScreen catalog={catalog} collection={snapshot} />;
}
