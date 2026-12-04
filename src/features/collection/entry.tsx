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
import { CollectionScreen } from "./screen";
import { Credits } from "./dialogs";
import { Button, buttonClass } from "../../components/ui/button";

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
        <StateBlock
          icon={<RefreshCw aria-hidden="true" size={26} />}
          title="Character catalog unavailable"
          text="Check your connection and try again."
        >
          <Button
            variant="primary"
            onClick={() => void query.refetch()}
            loading={query.isFetching}
          >
            Retry
          </Button>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </StateBlock>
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

export function StateBlock({
  icon,
  title,
  text,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      role="alert"
      className="mt-6 grid justify-items-center gap-3 rounded-xl border border-border bg-surface px-6 py-14 text-center text-text-3"
    >
      {icon}
      <h1 className="font-serif text-h1 font-semibold text-text">{title}</h1>
      <p className="max-w-sm font-serif text-body-serif text-text-2">{text}</p>
      {children && (
        <div className="flex flex-wrap justify-center gap-2">{children}</div>
      )}
    </div>
  );
}

/** Record-shaped skeleton. The only looping motion in the app, and it stops for reduced motion. */
function Loading({ message }: { message: string }) {
  return (
    <div role="status" aria-label={message} className="grid gap-3 pt-2">
      <p className="font-serif text-h1 font-semibold text-text">
        My Collection
      </p>
      <p className="font-sans text-small text-text-2">{message}</p>
      {Array.from({ length: 4 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="flex gap-3 rounded-xl border border-border bg-surface p-3"
        >
          <div className="aspect-[4/5] w-13 animate-pulse rounded-md bg-skeleton motion-reduce:animate-none" />
          <div className="grid flex-1 content-center gap-2">
            <div className="h-4 w-1/2 animate-pulse rounded-xs bg-skeleton motion-reduce:animate-none" />
            <div className="h-3 w-1/3 animate-pulse rounded-xs bg-skeleton motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  );
}

function PersonalCollection({ catalog }: { catalog: Catalog }) {
  const [store] = useState(createCollectionStore);
  const status = useStore(store, (state) => state.status);
  const issue = useStore(store, (state) => state.issue);
  const collection = useStore(store, (state) => state.collection);
  const toggle = useStore(store, (state) => state.toggle);
  const awaken = useStore(store, (state) => state.awaken);
  const markOwned = useStore(store, (state) => state.markOwned);
  const undo = useStore(store, (state) => state.undo);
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
      awaken={awaken}
      markOwned={markOwned}
      undo={undo}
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
      <StateBlock
        icon={<Link2Off aria-hidden="true" size={26} />}
        title="Collection link unavailable"
        text={snapshot}
      >
        <a className={buttonClass("secondary")} href="#roster">
          Open my collection
        </a>
      </StateBlock>
    );
  return <CollectionScreen catalog={catalog} collection={snapshot} />;
}
