"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { SealedRegion } from "../../components/ui/skeleton";
import { InlineNotice } from "../../components/ui/feedback";
import { styleLabels, type Catalog } from "../catalog/schema";
import { accountHeader } from "./cloud-model";
import {
  expirationSchema,
  sharePreviewSchema,
  type ShareAction,
  type ShareLink,
  type SharePrivacy,
} from "./hosted-share";
import type { Collection } from "./model";
import type { z } from "zod";
import { recordUsage } from "../usage/record";

export type HostedShareProps = {
  account: string;
  revision: number;
  ready: boolean;
};

export function HostedShareDialog({
  account,
  revision,
  ready,
  catalog,
  onClose,
}: HostedShareProps & {
  catalog: Catalog;
  onClose: () => void;
}) {
  const [privacy, setPrivacy] = useState<SharePrivacy>({
    stellar: true,
    rarity: true,
    points: true,
  });
  const [expiration, setExpiration] =
    useState<z.infer<typeof expirationSchema>>("30");
  const [review, setReview] = useState<{
    revision: number;
    privacy: SharePrivacy;
    collection: Collection;
    digest: string;
  }>();
  const [manage, setManage] = useState(false);
  const [revoke, setRevoke] = useState<string>();
  const [url, setUrl] = useState("");
  const [reference, setReference] = useState("");
  const [notice, setNotice] = useState("");
  const [copyError, setCopyError] = useState("");
  const reviewed = review?.revision === revision && review.privacy === privacy;
  const request = async (action?: ShareAction, signal?: AbortSignal) => {
    const response = await fetch("/api/shares", {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000),
      cache: "no-store",
      headers: {
        [accountHeader]: account,
        ...(action && { "Content-Type": "application/json" }),
      },
      ...(action && { method: "POST", body: JSON.stringify(action) }),
    });
    const body = await response.json();
    if (!response.ok)
      throw new Error(body.error ?? "Shared links are unavailable.");
    return body;
  };
  const links = useQuery<ShareLink[]>({
    queryKey: ["private-share-links", account],
    queryFn: ({ signal }) => request(undefined, signal),
    enabled: manage,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const mutation = useMutation({
    mutationKey: ["private-share-management", account],
    gcTime: 0,
    networkMode: "always",
    mutationFn: async (action: ShareAction) => {
      // Keep the raw link and preview out of TanStack's mutation cache.
      const body = await request(action);
      if (action.action === "preview") {
        const preview = sharePreviewSchema.parse(body);
        setReview({
          revision: action.revision,
          privacy: action.privacy,
          collection: preview.collection,
          digest: preview.review,
        });
      } else if (action.action === "create") {
        recordUsage("collection link created");
        setUrl(body.url);
        setReference(body.id);
        setNotice("Link created. Copy it before closing.");
        setReview(undefined);
      } else {
        setRevoke(undefined);
        setNotice("Link revoked.");
        await links.refetch();
      }
    },
  });
  const busy = mutation.isPending;
  const date = (value: string) =>
    new Date(value).toLocaleDateString("en", { dateStyle: "medium" });
  const dateTime = (value: string) =>
    new Date(value).toLocaleString("en", {
      dateStyle: "medium",
      timeStyle: "medium",
    });

  return (
    <Dialog
      title={manage ? "Manage shared links" : "Share collection"}
      onClose={onClose}
      closeDisabled={busy}
    >
      {mutation.error && (
        <InlineNotice tone="error">{mutation.error.message}</InlineNotice>
      )}
      {notice && (
        <p role="status" className="text-sm text-text-2">
          {notice}
        </p>
      )}
      {manage ? (
        <>
          <p className="text-sm text-text-2">
            Revocation blocks future opens. Visitors may still have saved copies
            or screenshots.
          </p>
          {links.isPending && (
            <SealedRegion slim message="Loading shared links…" />
          )}
          {links.error && (
            <InlineNotice
              tone="error"
              actions={
                <Button onClick={() => void links.refetch()}>Retry</Button>
              }
            >
              {links.error.message}
            </InlineNotice>
          )}
          {links.data?.length === 0 && (
            <p className="text-sm text-text-2">
              You haven’t created any hosted links.
            </p>
          )}
          <ul className="grid gap-2">
            {links.data?.map((link) => (
              <li
                key={link.id}
                className="grid gap-2 rounded-md border border-border p-3 text-sm"
              >
                <span className="font-semibold">{link.status}</span>
                <span className="break-all text-text-2">
                  Reference {link.id}
                </span>
                <span className="text-text-2">
                  Created {dateTime(link.createdAt)} ·{" "}
                  {link.expiresAt
                    ? `Expires ${date(link.expiresAt)}`
                    : "Never expires"}
                </span>
                {link.status === "Active" &&
                  (revoke === link.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        disabled={busy}
                        onClick={() =>
                          mutation.mutate({ action: "revoke", id: link.id })
                        }
                      >
                        Confirm revocation
                      </Button>
                      <Button
                        variant="tertiary"
                        disabled={busy}
                        onClick={() => setRevoke(undefined)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      className="justify-self-start"
                      disabled={busy}
                      onClick={() => setRevoke(link.id)}
                    >
                      Revoke
                    </Button>
                  ))}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="text-sm text-text-2">
            Anyone with the link can view a fixed snapshot of your saved cloud
            collection.
          </p>
          <fieldset disabled={busy} className="grid gap-2 text-sm">
            <legend className="mb-2 font-semibold">
              Include in the snapshot
            </legend>
            <p className="text-text-2">
              Owned playable forms are always included.
            </p>
            {(
              [
                ["stellar", "Stellar Awakening"],
                ["rarity", "Recorded rarity"],
                ["points", "Light/Shadow progression"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex min-h-8 cursor-pointer items-center gap-2"
              >
                <input
                  type="checkbox"
                  className="size-4 accent-owned-ink"
                  checked={privacy[key]}
                  onChange={(event) => {
                    setPrivacy({ ...privacy, [key]: event.target.checked });
                    setReview(undefined);
                    mutation.reset();
                  }}
                />
                {label}
              </label>
            ))}
            <label className="flex flex-wrap items-center gap-2">
              Expires after
              <select
                className="min-h-10 rounded-md border border-border-control bg-surface px-2 text-text"
                value={expiration}
                onChange={(event) =>
                  setExpiration(expirationSchema.parse(event.target.value))
                }
              >
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="never">Never</option>
              </select>
            </label>
          </fieldset>
          {!ready && (
            <InlineNotice>
              Wait for cloud saves to finish or refresh the cloud collection
              before sharing.
            </InlineNotice>
          )}
          {reviewed && (
            <Preview collection={review.collection} catalog={catalog} />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!ready || busy}
              loading={busy && mutation.variables?.action === "preview"}
              onClick={() => {
                setReview(undefined);
                mutation.mutate({ action: "preview", revision, privacy });
              }}
            >
              Preview snapshot
            </Button>
            <Button
              variant="primary"
              disabled={!ready || !reviewed || busy || mutation.error !== null}
              loading={busy && mutation.variables?.action === "create"}
              onClick={() => {
                setUrl("");
                if (!reviewed) return;
                setNotice("");
                setCopyError("");
                mutation.mutate({
                  action: "create",
                  revision,
                  privacy,
                  expiration,
                  review: review.digest,
                });
              }}
            >
              Create link
            </Button>
          </div>
          {url && (
            <div className="grid gap-2">
              <p className="break-all text-sm text-text-2">
                Reference {reference}
              </p>
              <input
                aria-label="Hosted share link"
                className="min-h-10 w-full rounded-md border border-border-control bg-surface px-2 text-sm"
                value={url}
                readOnly
                onFocus={(event) => event.target.select()}
              />
              <Button
                className="justify-self-start"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopyError("");
                    setNotice("Link copied.");
                  } catch {
                    setCopyError(
                      "Clipboard unavailable. Select and copy the link above.",
                    );
                  }
                }}
              >
                Copy link
              </Button>
              {copyError && (
                <InlineNotice tone="error">{copyError}</InlineNotice>
              )}
            </div>
          )}
          <p className="text-sm text-text-2">
            This address is shown once. To replace a lost address, create a new
            link and revoke the old one.
          </p>
        </>
      )}
      <Button
        variant="tertiary"
        className="justify-self-start"
        disabled={busy}
        onClick={() => {
          setManage(!manage);
          setNotice("");
          setRevoke(undefined);
          mutation.reset();
        }}
      >
        {manage ? "Back to sharing" : "Manage shared links"}
      </Button>
    </Dialog>
  );
}

function Preview({
  collection,
  catalog,
}: {
  collection: Collection;
  catalog: Catalog;
}) {
  const forms = new Map(catalog.forms.map((form) => [form.id, form]));
  const points = new Map(Object.entries(collection.points));
  const records = Object.entries(collection.forms);
  return (
    <details
      className="rounded-md border border-border bg-surface p-3 text-sm"
      open
    >
      <summary className="cursor-pointer font-semibold">
        Snapshot preview · {records.length} owned{" "}
        {records.length === 1 ? "form" : "forms"}
      </summary>
      <ul className="mt-2 max-h-36 list-inside list-disc overflow-y-auto text-text-2">
        {records.map(([id, form]) => {
          const entry = forms.get(id);
          const value = entry && points.get(entry.identityId);
          return (
            <li key={id}>
              {entry ? `${entry.name} · ${styleLabels[entry.style]}` : id}
              {form.rarity === undefined ? "" : ` · ${form.rarity}★`}
              {form.stellar === undefined
                ? ""
                : form.stellar
                  ? " · Stellar Awakened"
                  : " · Stellar Awakening not recorded as active"}
              {value === undefined ? "" : ` · ${value} Light/Shadow`}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
