"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useStore } from "zustand";
import { useQuery } from "@tanstack/react-query";
import { Cloud, Link2Off, RefreshCw } from "lucide-react";
import { catalogQuery, type CatalogReference } from "../catalog/query";
import type { Catalog } from "../catalog/schema";
import { createCollectionStore } from "./store";
import {
  decodeShare,
  parseShareMeta,
  snapshotOf,
  type ShareMeta,
} from "./share";
import { storageKey, type Collection } from "./model";
import {
  hostedPrefix,
  hostedSnapshotSchema,
  shareToken,
  unavailableShare,
  type SharePrivacy,
} from "./hosted-share";
import { useShareFragment } from "./hash";
import { CollectionScreen } from "./screen";
import { CollectionLoading } from "./loading";
import { usePreferences } from "./preferences";
import { Credits } from "./dialogs";
import { identityLookup } from "./identities";
import { Button, buttonClass } from "../../components/ui/button";
import dynamic from "next/dynamic";
import { guardEdit } from "./edits";
import { useAccountSession } from "../account/account";
import { useCloudCollection } from "./cloud-query";
import { CloudMigrationDialog, useGuestMigration } from "./cloud-migration";
import { InlineNotice } from "../../components/ui/feedback";

// Character Build is an unfinished prototype with sample data. It exists in development only.
const BuildPreview =
  process.env.NODE_ENV === "development"
    ? dynamic(() =>
        import("../preview/previews").then((module) => module.BuildPreview),
      )
    : null;

/** Form IDs the catalog confirms as eligible for Stellar Awakening. */
function useStellarEligible(catalog: Catalog) {
  return useMemo(() => {
    const ids = new Set(
      catalog.forms.filter((form) => form.stellar === true).map((f) => f.id),
    );
    return (id: string) => ids.has(id);
  }, [catalog.forms]);
}

export type Screen = "collection" | "shared" | "team" | "build";

export type CloudSaveState = "pending" | "failed" | "uncertain" | null;
type ReportCloudStatus = (
  account: string,
  status: string | null,
  saveState: CloudSaveState,
) => void;

const pad = "px-4 md:px-6 lg:px-8";

export function CollectionEntry({
  reference,
  screen,
  onScreen,
  onSaveIssue,
  onCloudStatus,
  hostedOnly = false,
}: {
  reference: CatalogReference;
  screen: Screen;
  onScreen: (screen: Screen) => void;
  onSaveIssue: (issue: boolean) => void;
  onCloudStatus: ReportCloudStatus;
  hostedOnly?: boolean;
}) {
  const fragment = useShareFragment();
  const { session, expire, guest } = useAccountSession();
  const query = useQuery(catalogQuery(reference));
  const loadingVariant =
    hostedOnly || fragment
      ? "shared"
      : screen === "shared"
        ? "preview"
        : "mine";
  useLayoutEffect(() => {
    if (!usePreferences.getState().ready)
      void usePreferences.persist.rehydrate();
  }, []);
  if (!hostedOnly && fragment === "" && session.state === "offline")
    return (
      <div className={`mx-auto max-w-[1240px] ${pad}`}>
        <StateBlock
          icon={<Cloud size={26} aria-hidden="true" />}
          title="You’re offline"
          text="You can use Guest Mode if the character catalog is available in this browser."
        >
          <Button onClick={guest}>Continue as guest</Button>
        </StateBlock>
      </div>
    );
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
  if (!query.data || fragment === null)
    return (
      <CollectionLoading
        message="Loading the character catalog…"
        variant={loadingVariant}
      />
    );
  if (
    hostedOnly ||
    (fragment && !(session.state === "signed-in" && session.cloud))
  )
    return (
      <SharedCollection
        key={fragment}
        catalog={query.data}
        fragment={fragment}
        hostedOnly={hostedOnly}
      />
    );
  if (session.state === "loading")
    return (
      <CollectionLoading
        message="Checking your account…"
        variant={loadingVariant}
      />
    );
  if (
    session.state === "expired" ||
    session.state === "unavailable" ||
    (session.state === "signed-in" && !session.cloud)
  ) {
    return (
      <div className={`mx-auto max-w-[1240px] ${pad}`}>
        <StateBlock
          icon={<Cloud size={26} aria-hidden="true" />}
          title={
            session.state === "expired"
              ? "Session expired"
              : "Cloud collection unavailable"
          }
          text="Your collection on this device is still available in Guest Mode."
        >
          {session.state !== "signed-in" && (
            <Button onClick={guest}>Continue as guest</Button>
          )}
          <Button onClick={() => window.location.reload()}>
            Check session
          </Button>
        </StateBlock>
      </div>
    );
  }
  if (session.state === "signed-in")
    return (
      <CloudCollection
        key={session.account.id}
        account={session.account.id}
        catalog={query.data}
        screen={screen}
        onScreen={onScreen}
        onCloudStatus={onCloudStatus}
        expire={expire}
        fragment={fragment}
      />
    );
  return (
    <PersonalCollection
      catalog={query.data}
      screen={screen}
      onScreen={onScreen}
      onSaveIssue={onSaveIssue}
    />
  );
}

function CloudCollection({
  account,
  catalog,
  screen,
  onScreen,
  onCloudStatus,
  expire,
  fragment,
}: {
  account: string;
  catalog: Catalog;
  screen: Screen;
  onScreen: (screen: Screen) => void;
  onCloudStatus: ReportCloudStatus;
  expire: () => void;
  fragment: string;
}) {
  const cloud = useCloudCollection(account, expire);
  const migration = useGuestMigration(account);
  const eligible = useStellarEligible(catalog);
  const [includeAwakenings, setIncludeAwakenings] = useState(true);
  const status = !cloud.online
    ? "Offline — cloud changes unavailable"
    : cloud.saving
      ? "Saving changes…"
      : cloud.uncertain
        ? "Cloud save outcome unknown"
        : cloud.issue
          ? "Changes could not be saved"
          : cloud.queryError
            ? "Cloud collection unavailable"
            : cloud.data
              ? "Saved to cloud"
              : "Loading cloud collection";

  const saveState: CloudSaveState = cloud.saving
    ? "pending"
    : cloud.uncertain
      ? "uncertain"
      : cloud.issue
        ? "failed"
        : null;

  useEffect(
    () => onCloudStatus(account, status, saveState),
    [account, onCloudStatus, status, saveState],
  );
  useEffect(
    () => () => onCloudStatus(account, null, null),
    [account, onCloudStatus],
  );

  if (fragment)
    return (
      <SharedCollection
        key={fragment}
        catalog={catalog}
        fragment={fragment}
        hostedOnly={false}
      />
    );

  if (!cloud.data)
    return cloud.queryError || !cloud.online ? (
      <div className={`mx-auto max-w-[1240px] ${pad}`}>
        <StateBlock
          icon={<Cloud size={26} aria-hidden="true" />}
          title={status}
          text="Your cloud collection will be available when the connection returns."
        >
          <Button disabled={!cloud.online} onClick={() => void cloud.refresh()}>
            Retry
          </Button>
        </StateBlock>
      </div>
    ) : (
      <CollectionLoading
        message="Loading cloud collection…"
        variant={screen === "shared" ? "preview" : "mine"}
      />
    );

  const { collection, confirmed } = cloud.data;
  if (screen === "team") return null;
  if (screen === "build" && BuildPreview)
    return <BuildPreview catalog={catalog} />;
  if (screen === "shared")
    return (
      <CollectionScreen
        key="preview"
        variant="preview"
        sharedPrivacy={{
          stellar: includeAwakenings,
          rarity: true,
          points: true,
        }}
        catalog={catalog}
        collection={snapshotOf(
          confirmed.collection,
          includeAwakenings,
          identityLookup(catalog.forms),
        )}
        onOpenMine={() => onScreen("collection")}
      />
    );

  return (
    <>
      {(cloud.issue ||
        cloud.queryError ||
        migration.unreadable ||
        (migration.candidate && !migration.open)) && (
        <div
          className={`mx-auto flex max-w-[1700px] flex-wrap items-center justify-between gap-1 pt-2 ${pad}`}
        >
          {(cloud.issue || cloud.queryError) && (
            <InlineNotice tone="error" className="basis-full">
              {cloud.issue ||
                "Your confirmed cloud collection is still displayed. Refresh to check for changes."}
            </InlineNotice>
          )}
          {migration.unreadable && (
            <InlineNotice className="basis-full">
              The local copy couldn’t be opened. It remains available for
              recovery in Guest Mode.
            </InlineNotice>
          )}
          {migration.candidate && !migration.open && (
            <Button className="ml-auto" onClick={() => migration.setOpen(true)}>
              Review local collection
            </Button>
          )}
        </div>
      )}
      <CollectionScreen
        variant="mine"
        catalog={catalog}
        collection={collection}
        confirmedCollection={confirmed.collection}
        importPending={Boolean(migration.candidate)}
        editorCloud={{
          online: cloud.online,
          uncertain: cloud.uncertain,
          saving: cloud.saving,
          refresh: cloud.refresh,
        }}
        confirmedRevision={confirmed.revision}
        replacementBlocked={
          cloud.saving || cloud.uncertain || cloud.queryError || !cloud.online
        }
        hostedShare={{
          account,
          revision: confirmed.revision,
          ready:
            cloud.online && !cloud.saving && !cloud.issue && !cloud.queryError,
        }}
        onRefreshCloud={() => void cloud.refresh()}
        refreshDisabled={!cloud.online || cloud.saving}
        includeAwakenings={includeAwakenings}
        onIncludeAwakenings={setIncludeAwakenings}
        onPreviewShared={() => onScreen("shared")}
        toggle={(id) => cloud.edit({ kind: "toggle", id })}
        awaken={(id, awakened) => {
          const edit = guardEdit(
            collection,
            { kind: "awaken", id, awakened },
            eligible,
          );
          return edit ? cloud.edit(edit) : null;
        }}
        markOwned={(ids) => cloud.edit({ kind: "bulk", ids })}
        update={(command) => {
          const edit = guardEdit(collection, command, eligible);
          return edit ? cloud.edit(edit) : null;
        }}
        undo={cloud.undo}
        replace={async (incoming, revision) =>
          (await cloud.enqueue(
            { kind: "replace", collection: incoming },
            revision,
          ))
            ? "saved"
            : "blocked"
        }
      />
      {migration.candidate && migration.open && (
        <CloudMigrationDialog
          key={migration.candidate.marker}
          cloud={confirmed}
          local={migration.candidate.collection}
          busy={cloud.saving}
          blocked={cloud.uncertain || cloud.queryError || !cloud.online}
          onClose={() => migration.setOpen(false)}
          submit={async (operation, revision) => {
            const marker = migration.candidate?.marker;
            if (!marker || !(await cloud.enqueue(operation, revision)))
              return false;
            migration.complete(marker);
            return true;
          }}
        />
      )}
    </>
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
      <h1 className="font-serif text-[26px] text-text lg:text-[34px]">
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

function PersonalCollection({
  catalog,
  screen,
  onScreen,
  onSaveIssue,
}: {
  catalog: Catalog;
  screen: Screen;
  onScreen: (screen: Screen) => void;
  onSaveIssue: (issue: boolean) => void;
}) {
  const [store] = useState(createCollectionStore);
  const eligible = useStellarEligible(catalog);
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
    () =>
      snapshotOf(collection, includeAwakenings, identityLookup(catalog.forms)),
    [collection, includeAwakenings, catalog.forms],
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
  useEffect(() => () => onSaveIssue(false), [onSaveIssue]);

  if (status === "loading")
    return (
      <CollectionLoading
        message="Restoring your collection…"
        variant={screen === "shared" ? "preview" : "mine"}
      />
    );
  if (screen === "team") return null;
  if (screen === "build" && BuildPreview)
    return <BuildPreview catalog={catalog} />;
  if (screen === "shared")
    return (
      <CollectionScreen
        key="preview"
        variant="preview"
        sharedPrivacy={{
          stellar: includeAwakenings,
          rarity: true,
          points: true,
        }}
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
      awaken={(id, awakened) =>
        guardEdit(collection, { kind: "awaken", id, awakened }, eligible)
          ? awaken(id, awakened)
          : null
      }
      markOwned={markOwned}
      undo={undo}
      update={(command) => {
        const edit = guardEdit(collection, command, eligible);
        return edit?.kind === "details" || edit?.kind === "points"
          ? update(edit)
          : null;
      }}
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
  hostedOnly,
}: {
  catalog: Catalog;
  fragment: string;
  hostedOnly: boolean;
}) {
  const [snapshot, setSnapshot] = useState<
    | { collection: Collection; privacy?: SharePrivacy; meta?: ShareMeta }
    | string
    | null
  >(null);
  useEffect(() => {
    const controller = new AbortController();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && hostedOnly) window.location.reload();
    };
    window.addEventListener("pageshow", restore);
    const load = async () => {
      if (!hostedOnly)
        return {
          collection: await decodeShare(fragment),
          meta: parseShareMeta(fragment),
        };
      const token = fragment.slice(hostedPrefix.length);
      if (!fragment.startsWith(hostedPrefix) || !shareToken.test(token))
        throw new Error(unavailableShare);
      const response = await fetch("/api/shares/resolve", {
        method: "POST",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        credentials: "omit",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error ?? unavailableShare);
      }
      const { collection, privacy } = hostedSnapshotSchema.parse(
        await response.json(),
      );
      return {
        privacy,
        collection: snapshotOf(
          collection,
          privacy.stellar,
          identityLookup(catalog.forms),
          privacy,
        ),
      };
    };
    load().then(
      (collection) => {
        if (!controller.signal.aborted) setSnapshot(collection);
      },
      (error: Error) => {
        if (!controller.signal.aborted)
          setSnapshot(
            error instanceof TypeError
              ? "Check your connection and reload to try again."
              : error.message,
          );
      },
    );
    return () => {
      controller.abort();
      window.removeEventListener("pageshow", restore);
    };
  }, [catalog.forms, fragment, hostedOnly]);
  if (snapshot === null)
    return (
      <CollectionLoading
        message="Opening the shared collection…"
        variant="shared"
      />
    );
  if (typeof snapshot === "string")
    return (
      <div className={`mx-auto max-w-[1240px] ${pad}`}>
        <StateBlock
          icon={<Link2Off aria-hidden="true" size={26} />}
          title="Collection link unavailable"
          text={snapshot}
        >
          <a
            className={buttonClass("secondary")}
            href={hostedOnly ? "/" : "#roster"}
          >
            Open my collection
          </a>
        </StateBlock>
      </div>
    );
  return (
    <CollectionScreen
      variant="shared"
      catalog={catalog}
      collection={snapshot.collection}
      sharedPrivacy={snapshot.privacy}
      sharedMeta={snapshot.meta}
      sharedReturnHref={hostedOnly ? "/" : "#roster"}
    />
  );
}
