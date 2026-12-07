"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  InlineNotice,
  ToastRegion,
  type ToastMessage,
} from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import { useAccountSession } from "../account/account";
import { newShareCommandId, type ShareLinkItem } from "./api";
import {
  ShareRequestError,
  fetchShareOverview,
  sendRevoke,
  shareLinksKey,
} from "./client";
import { shortDate } from "./format";

const status = {
  active: {
    label: "Active",
    dot: "bg-success",
    halo: "shadow-[0_0_0_4px_var(--ef-success-tint)]",
  },
  expired: {
    label: "Expired",
    dot: "bg-text-3",
    halo: "shadow-[0_0_0_4px_var(--ef-secondary)]",
  },
  revoked: {
    label: "Revoked",
    dot: "bg-error",
    halo: "shadow-[0_0_0_4px_var(--ef-error-tint)]",
  },
} as const;

function whenLine(link: ShareLinkItem) {
  const first =
    link.status === "revoked" && link.revokedAt
      ? `Revoked ${shortDate(link.revokedAt)}`
      : link.status === "expired" && link.expiresAt
        ? `Expired ${shortDate(link.expiresAt)}`
        : link.expiresAt
          ? `Expires ${shortDate(link.expiresAt)}`
          : "No expiry";
  return `${first} · Published ${shortDate(link.createdAt)}`;
}

function LinkRow({
  link,
  confirming,
  busy,
  error,
  onAsk,
  onKeep,
  onRevoke,
}: {
  link: ShareLinkItem;
  confirming: boolean;
  busy: boolean;
  error: string | null;
  onAsk: () => void;
  onKeep: () => void;
  onRevoke: () => void;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) keep.current?.focus();
  }, [confirming]);
  const meta = status[link.status];
  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-xl px-3 py-2.5",
        confirming ? "bg-error-tint" : "bg-surface",
      )}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={cn("size-2.5 shrink-0 rounded-full", meta.dot, meta.halo)}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <span
            className={cn(
              "font-sans text-[15px] font-semibold [overflow-wrap:anywhere]",
              link.status !== "active" && "text-text-2",
            )}
          >
            {link.name}
          </span>
          <span className="font-sans text-[13px] text-text-2">
            <span className="sr-only">{meta.label}. </span>
            {whenLine(link)}
          </span>
        </div>
        {link.status === "active" && !confirming && (
          <Button
            id={`revoke-${link.id}`}
            variant="tertiary"
            className="text-error"
            aria-label={`Revoke link “${link.name}”`}
            onClick={onAsk}
          >
            Revoke
          </Button>
        )}
      </div>
      {confirming && (
        <div
          role="alertdialog"
          aria-label="Revoke link"
          className="flex flex-wrap items-center gap-2 pl-[22px]"
        >
          <p className="min-w-56 flex-1 font-sans text-[14px] text-text-2">
            New visitors will no longer be able to open this link. Teams already
            copied by other players are unaffected.
          </p>
          <Button ref={keep} disabled={busy} onClick={onKeep}>
            Keep
          </Button>
          <Button variant="destructive" loading={busy} onClick={onRevoke}>
            Revoke link
          </Button>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="pl-[22px] font-sans text-[13.5px] text-error"
        >
          {error}
        </p>
      )}
    </li>
  );
}

/** Every link the account has published, named as it was when published. Addresses are never shown again. */
export function PublishedLinks({ onBack }: { onBack: () => void }) {
  const { session, openAccount } = useAccountSession();
  const client = useQueryClient();
  const account = session.state === "signed-in" ? session.account.id : null;
  const overview = useQuery({
    queryKey: shareLinksKey(account ?? ""),
    queryFn: ({ signal }) => fetchShareOverview(account!, signal),
    enabled: account !== null,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const toastCount = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function revoke(link: ShareLinkItem) {
    if (!account || !overview.data) return;
    setBusy(true);
    setProblem(null);
    try {
      await sendRevoke(account, {
        generation: overview.data.generation,
        commandId: newShareCommandId(),
        operation: { kind: "revoke", shareId: link.id },
      });
      setConfirming(null);
      await client.invalidateQueries({ queryKey: shareLinksKey(account) });
      heading.current?.focus({ preventScroll: true });
      setToast({
        id: ++toastCount.current,
        message: "Link revoked. New visitors can no longer open it.",
      });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setToast(null), 4000);
    } catch (error) {
      setProblem({
        id: link.id,
        message:
          error instanceof ShareRequestError && error.uncertain
            ? "We couldn’t confirm the result. The list was refreshed; revoke again if the link is still active."
            : error instanceof Error
              ? error.message
              : "The link couldn’t be revoked.",
      });
      setConfirming(null);
      void client.invalidateQueries({ queryKey: shareLinksKey(account) });
    } finally {
      setBusy(false);
    }
  }

  const links = overview.data?.links ?? [];
  const activeCount = links.filter((link) => link.status === "active").length;
  return (
    <section
      aria-labelledby="published-links-title"
      className="mx-auto flex max-w-[1100px] flex-col gap-4.5"
    >
      <Button
        variant="tertiary"
        className="-ml-3 self-start"
        icon={<ChevronLeft size={16} aria-hidden="true" />}
        onClick={onBack}
      >
        Teams
      </Button>
      <div className="flex flex-col gap-1">
        <h1
          id="published-links-title"
          ref={heading}
          tabIndex={-1}
          className="font-serif text-[30px] leading-[1.1] outline-none"
        >
          Published links
        </h1>
        {overview.data && (
          <p className="font-sans text-[14px] text-text-2">
            {activeCount} of {overview.data.activeLimit} active links · revoke
            any time
          </p>
        )}
      </div>
      {account === null ? (
        <InlineNotice
          tone="info"
          title="Published links belong to your account"
          actions={
            session.state === "guest" || session.state === "expired" ? (
              <Button onClick={openAccount}>Sign in</Button>
            ) : undefined
          }
        >
          {session.state === "loading"
            ? "Checking your account…"
            : "Sign in to see the links you’ve published and revoke them."}
        </InlineNotice>
      ) : overview.isPending ? (
        <div
          role="status"
          aria-label="Loading published links"
          className="flex flex-col gap-2"
        >
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="h-[68px] animate-pulse rounded-xl bg-skeleton motion-reduce:animate-none"
            />
          ))}
        </div>
      ) : overview.isError ? (
        <InlineNotice
          tone="error"
          actions={
            <Button onClick={() => void overview.refetch()}>Retry</Button>
          }
        >
          {overview.error instanceof ShareRequestError
            ? overview.error.message
            : "Published links couldn’t be loaded."}
        </InlineNotice>
      ) : links.length === 0 ? (
        <p className="font-sans text-[14.5px] text-text-2">
          You haven’t published any links yet. Open a team and choose Share team
          to create one.
        </p>
      ) : (
        <ul
          aria-label="Published links"
          className="m-0 flex list-none flex-col gap-2 p-0"
        >
          {links.map((link) => (
            <LinkRow
              key={link.id}
              link={link}
              confirming={confirming === link.id}
              busy={busy && confirming === link.id}
              error={problem?.id === link.id ? problem.message : null}
              onAsk={() => {
                setProblem(null);
                setConfirming(link.id);
              }}
              onKeep={() => {
                setConfirming(null);
                window.requestAnimationFrame(() =>
                  document.getElementById(`revoke-${link.id}`)?.focus(),
                );
              }}
              onRevoke={() => void revoke(link)}
            />
          ))}
        </ul>
      )}
      <p className="max-w-[66ch] font-sans text-[13.5px] text-text-2 [text-wrap:pretty]">
        Each link shows the name it was published with. Links outlive their
        source: a deleted or renamed team’s links keep working until they expire
        or you revoke them. The address is only shown once, right after
        publishing.
      </p>
      <ToastRegion toast={toast} onDismiss={() => setToast(null)} />
    </section>
  );
}
