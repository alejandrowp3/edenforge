"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { useQuery } from "@tanstack/react-query";
import { Link2Off, RefreshCw } from "lucide-react";
import { catalogQuery, type CatalogReference } from "../catalog/query";
import type { Catalog } from "../catalog/schema";
import { createCollectionStore } from "./store";
import { decodeShare } from "./share";
import { storageKey, type Collection } from "./model";
import { useShareFragment } from "./hash";
import { CollectionScreen } from "./screen";
import { Credits, snapshotOf } from "./dialogs";
import { Button, buttonClass } from "../../components/ui/button";
import { BuildPreview, TeamPreview } from "../preview/previews";
import { demoStorage } from "../../spike/demo";
import { spikeEnabled, useSpike } from "../../spike/store";

export type Screen = "collection" | "shared" | "team" | "build";

const pad = "px-4 md:px-6 lg:px-8";

export function CollectionEntry({
  reference,
  screen,
  onScreen,
  onSaveIssue,
}: {
  reference: CatalogReference;
  screen: Screen;
  onScreen: (screen: Screen) => void;
  onSaveIssue: (issue: boolean) => void;
}) {
  const fragment = useShareFragment();
  const query = useQuery(catalogQuery(reference));
  const spikeReady = useSpike((state) => state.ready);
  const demo = useSpike((state) => state.demo) && spikeEnabled;
  if (query.isError) {
    return (
      <div className={`mx-auto max-w-[1240px] ${pad}`}>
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
      </div>
    );
  }
  if (!query.data || fragment === null || !spikeReady)
    return <Loading message="Loading the character catalog…" />;
  return fragment ? (
    <SharedCollection key={fragment} catalog={query.data} fragment={fragment} />
  ) : (
    <PersonalCollection
      key={demo ? "demo" : "mine"}
      demo={demo}
      catalog={query.data}
      screen={screen}
      onScreen={onScreen}
      onSaveIssue={onSaveIssue}
    />
  );
}

export function StateBlock({
  icon,
  title,
  text,
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="mt-6 grid justify-items-center gap-3 rounded-lg border border-border bg-surface px-6 py-14 text-center text-text-3"
    >
      {icon}
      <h1 className="font-serif text-[26px] font-semibold text-text lg:text-[34px]">
        {title}
      </h1>
      <p className="max-w-sm font-sans text-[15px] leading-normal text-text-2">
        {text}
      </p>
      {children && (
        <div className="flex flex-wrap justify-center gap-2">{children}</div>
      )}
    </div>
  );
}

/** Record-shaped skeletons. The only looping motion in the app; it stops for reduced motion. */
function Loading({ message }: { message: string }) {
  return (
    <div
      className={`mx-auto flex max-w-[1240px] flex-col gap-3.5 pb-12 pt-5 ${pad}`}
    >
      <h1 className="font-serif text-[26px] font-semibold leading-[1.06] lg:text-[34px]">
        My Collection
      </h1>
      <p role="status" className="font-sans text-[13.5px] text-text-3">
        {message}
      </p>
      <div
        aria-busy="true"
        aria-label="Loading collection"
        className="grid gap-3 md:grid-cols-2"
      >
        {Array.from({ length: 8 }, (_, index) => (
          <div
            key={index}
            className="grid grid-cols-[52px_minmax(0,1fr)] gap-3 rounded-lg border border-border bg-surface p-2.5 md:grid-cols-[60px_minmax(0,1fr)]"
          >
            <span className="aspect-[4/5] animate-pulse rounded-md bg-skeleton motion-reduce:animate-none" />
            <span className="flex flex-col gap-2 pt-1">
              <span
                className="h-3.5 animate-pulse rounded-[4px] bg-skeleton motion-reduce:animate-none"
                style={{ width: `${50 + ((index * 37) % 40)}%` }}
              />
              <span className="h-2.5 w-2/5 animate-pulse rounded-[4px] bg-skeleton motion-reduce:animate-none" />
              <span className="mt-1 flex gap-1.5">
                <span className="h-8 w-16 rounded-md bg-skeleton" />
                <span className="h-8 w-16 rounded-md bg-skeleton" />
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function PersonalCollection({
  demo,
  catalog,
  screen,
  onScreen,
  onSaveIssue,
}: {
  demo: boolean;
  catalog: Catalog;
  screen: Screen;
  onScreen: (screen: Screen) => void;
  onSaveIssue: (issue: boolean) => void;
}) {
  const [store] = useState(() =>
    demo
      ? createCollectionStore(() => demoStorage(catalog))
      : createCollectionStore(),
  );
  const [includeAwakenings, setIncludeAwakenings] = useState(true);
  const status = useStore(store, (state) => state.status);
  const issue = useStore(store, (state) => state.issue);
  const collection = useStore(store, (state) => state.collection);
  const toggle = useStore(store, (state) => state.toggle);
  const awaken = useStore(store, (state) => state.awaken);
  const markOwned = useStore(store, (state) => state.markOwned);
  const undo = useStore(store, (state) => state.undo);
  const update = useStore(store, (state) => state.update);
  const replace = useStore(store, (state) => state.replace);
  const preview = useMemo(
    () => snapshotOf(collection, includeAwakenings),
    [collection, includeAwakenings],
  );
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
  useEffect(
    () => onSaveIssue(Boolean(issue) || status === "protected"),
    [issue, status, onSaveIssue],
  );

  if (status === "loading")
    return <Loading message="Restoring your collection…" />;
  if (screen === "team") return <TeamPreview catalog={catalog} />;
  if (screen === "build") return <BuildPreview catalog={catalog} />;
  if (screen === "shared")
    return (
      <CollectionScreen
        variant="preview"
        catalog={catalog}
        collection={preview}
        onOpenMine={() => onScreen("collection")}
      />
    );
  return (
    <CollectionScreen
      variant="mine"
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
      includeAwakenings={includeAwakenings}
      onIncludeAwakenings={setIncludeAwakenings}
      onPreviewShared={() => onScreen("shared")}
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
      <div className={`mx-auto max-w-[1240px] ${pad}`}>
        <StateBlock
          icon={<Link2Off aria-hidden="true" size={26} />}
          title="Collection link unavailable"
          text={snapshot}
        >
          <a className={buttonClass("secondary")} href="#roster">
            Open my collection
          </a>
        </StateBlock>
      </div>
    );
  return (
    <CollectionScreen
      variant="shared"
      catalog={catalog}
      collection={snapshot}
    />
  );
}
