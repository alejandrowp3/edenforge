"use client";

import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { Dialog } from "../../components/dialog";
import {
  mergeCollections,
  type CloudOperation,
  type CloudSnapshot,
} from "./cloud-model.ts";
import { storageKey, type Collection } from "./model.ts";
import { readGuestCollection } from "./store.ts";

type Candidate = { collection: Collection; marker: string };

async function guestCandidate(account: string): Promise<Candidate | null> {
  const collection = readGuestCollection(localStorage);
  if (
    !Object.keys(collection.forms).length &&
    !Object.keys(collection.points).length
  )
    return null;
  const canonical = JSON.stringify([
    account,
    Object.entries(collection.forms)
      .sort()
      .map(([id, form]) => [
        id,
        form.owned,
        form.rarity ?? null,
        form.stellar ?? null,
      ]),
    Object.entries(collection.points).sort(),
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical),
  );
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const marker = `edenforge-cloud-import-${hash}`;
  return localStorage.getItem(marker) ? null : { collection, marker };
}

export function useGuestMigration(account: string) {
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [open, setOpen] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    function load() {
      const current = ++generation;
      void guestCandidate(account).then(
        (value) => {
          if (cancelled || current !== generation) return;
          setUnreadable(false);
          setCandidate(value);
          setOpen(Boolean(value));
        },
        () => {
          if (cancelled || current !== generation) return;
          setCandidate(null);
          setOpen(false);
          setUnreadable(true);
        },
      );
    }
    load();
    function onStorage(event: StorageEvent) {
      if (
        event.key === storageKey ||
        event.key?.startsWith("edenforge-cloud-import-")
      )
        load();
    }
    window.addEventListener("storage", onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", onStorage);
    };
  }, [account]);

  return {
    candidate,
    open,
    setOpen,
    unreadable,
    complete: (marker: string) => {
      try {
        localStorage.setItem(marker, "1");
      } catch {
        /* The committed collection is independent of this reminder. */
      }
      setCandidate(null);
      setOpen(false);
    },
  };
}

function summary(collection: Collection) {
  const records = Object.values(collection.forms);
  return `${records.filter((form) => form.owned).length} owned · ${records.length} form records · ${Object.keys(collection.points).length} Light/Shadow records`;
}

export function CloudMigrationDialog({
  cloud: latest,
  local,
  onClose,
  submit,
  busy,
  blocked,
}: {
  cloud: CloudSnapshot;
  local: Collection;
  onClose: () => void;
  submit: (operation: CloudOperation, revision: number) => Promise<boolean>;
  busy: boolean;
  blocked: boolean;
}) {
  const [cloud, setReviewed] = useState(latest);
  const [choice, setChoice] = useState<"merge" | "replace" | null>(null);
  const [prefer, setPrefer] = useState<"cloud" | "local" | null>(null);
  const [failed, setFailed] = useState(false);
  const cloudEmpty =
    !Object.keys(cloud.collection.forms).length &&
    !Object.keys(cloud.collection.points).length;
  const preview = mergeCollections(cloud.collection, local, prefer ?? "cloud");
  const conflicts = preview.formConflicts + preview.pointConflicts;
  const stale = cloud.revision !== latest.revision;

  async function confirm(operation: CloudOperation) {
    if (stale || blocked || busy) return;
    setFailed(false);
    if (!(await submit(operation, cloud.revision))) setFailed(true);
  }

  return (
    <Dialog title="Bring your collection to this account" onClose={onClose}>
      <p className="text-text-2">
        Your collection on this device stays available in Guest Mode. Choose
        what to save to this account.
      </p>
      <dl className="grid gap-3 rounded-md border border-border bg-surface p-4 sm:grid-cols-2">
        <div>
          <dt className="font-semibold">On this device</dt>
          <dd className="text-sm text-text-2">{summary(local)}</dd>
        </div>
        <div>
          <dt className="font-semibold">In this account</dt>
          <dd className="text-sm text-text-2">{summary(cloud.collection)}</dd>
        </div>
      </dl>
      {choice === "merge" && conflicts > 0 && (
        <fieldset className="grid gap-2 rounded-md border border-border p-3">
          <legend className="px-1 font-semibold">Conflicting values</legend>
          <p className="text-sm text-text-2">
            {preview.formConflicts} form records and {preview.pointConflicts}{" "}
            Light/Shadow records differ. Choose which values to keep when they
            conflict.
          </p>
          {(["cloud", "local"] as const).map((target) => (
            <label key={target} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="cloud-merge-preference"
                checked={prefer === target}
                onChange={() => setPrefer(target)}
              />
              {target === "cloud"
                ? "Keep cloud values in conflicts"
                : "Keep local values in conflicts"}
            </label>
          ))}
        </fieldset>
      )}
      {choice && (choice !== "merge" || !conflicts || prefer) && (
        <div className="grid gap-1 text-sm text-text-2">
          <strong className="text-text">Preview after confirmation</strong>
          <span>
            {summary(choice === "merge" ? preview.collection : local)}
          </span>
          {choice === "replace" && !cloudEmpty && (
            <span>
              Cloud entries missing from this device’s collection will be
              removed.
            </span>
          )}
        </div>
      )}
      {failed && (
        <InlineNotice tone="error">
          The cloud collection could not be updated. Review the latest
          collection and try again.
        </InlineNotice>
      )}
      {stale ? (
        <InlineNotice
          actions={
            <Button
              disabled={busy || blocked}
              onClick={() => {
                setReviewed(latest);
                setChoice(null);
                setPrefer(null);
                setFailed(false);
              }}
            >
              Review latest collection
            </Button>
          }
        >
          The cloud collection changed. Review it again and choose which values
          to keep.
        </InlineNotice>
      ) : choice ? (
        <div className="flex flex-wrap gap-2">
          <Button
            loading={busy}
            disabled={
              blocked || (choice === "merge" && conflicts > 0 && !prefer)
            }
            variant={
              choice === "replace" && !cloudEmpty ? "destructive" : "primary"
            }
            onClick={() =>
              void confirm({
                kind: "replace",
                collection: choice === "merge" ? preview.collection : local,
              })
            }
          >
            {choice === "merge"
              ? "Confirm merge"
              : cloudEmpty
                ? "Confirm import"
                : "Confirm replacement"}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setChoice(null);
              setFailed(false);
            }}
          >
            Back
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            loading={busy}
            variant="primary"
            onClick={() => setChoice(cloudEmpty ? "replace" : "merge")}
          >
            {cloudEmpty ? "Import local collection" : "Review merge"}
          </Button>
          <Button
            disabled={busy}
            onClick={() => void confirm({ kind: "keep" })}
          >
            Keep cloud collection
          </Button>
          {!cloudEmpty && (
            <Button
              disabled={busy}
              variant="tertiary"
              onClick={() => setChoice("replace")}
            >
              Review replacement
            </Button>
          )}
          <Button disabled={busy} variant="tertiary" onClick={onClose}>
            Decide later
          </Button>
        </div>
      )}
    </Dialog>
  );
}
