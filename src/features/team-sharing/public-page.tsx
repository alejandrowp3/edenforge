"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Copy } from "lucide-react";
import { Symbol } from "../../components/brand/brand";
import {
  Button,
  buttonClass,
  primaryClass,
  PrimaryFrame,
} from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import { motion, useReducedMotion } from "motion/react";
import { t } from "../../lib/motion";
import { useAccountSession } from "../account/account";
import { catalogQuery, type CatalogReference } from "../catalog/query";
import type { Catalog } from "../catalog/schema";
import { readShareToken, type ResolvedTeam } from "./api";
import { CopyDialog } from "./copy-dialog";
import type { HeldCopy } from "./copy-client";
import { clearCopyReturn, copyReturnKey, readCopyReturn } from "./copy-return";
import { expiryLine } from "./format";
import { PolicyFooter } from "../policy/report";
import { Busy, Closed, resolveShare } from "./resolve";
import { Lineup, PublicSections } from "./team-view";
import { buildTeamView } from "./view";

const subscribe = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
};

function Header({ action }: { action?: boolean }) {
  return (
    <header className="sticky top-0 z-10 flex h-[calc(52px+var(--ef-safe-top))] items-center gap-2 min-[360px]:gap-2.5 border-b border-border bg-plate px-4 pt-[var(--ef-safe-top)] backdrop-blur-md">
      <Symbol size={24} gold />
      <span className="font-serif text-[19px] tracking-[0.01em]">
        EdenForge
      </span>
      <span className="min-w-0 truncate whitespace-nowrap font-sans text-[12.5px] text-text-3">
        Shared team
      </span>
      <span className="flex-1" />
      {action && (
        <Link
          href="/"
          className="inline-flex h-11 items-center whitespace-nowrap rounded-md px-2 font-sans text-[13px] font-medium text-gold-ink hover:underline hover:underline-offset-2"
        >
          Open EdenForge
        </Link>
      )}
    </header>
  );
}

function Unavailable() {
  return (
    <div className="flex min-h-dvh flex-col ef-edition ef-public text-text">
      <Header />
      <main className="grid flex-1 place-items-center px-5 py-8">
        <div className="flex max-w-[440px] flex-col items-center gap-3.5 text-center">
          <div
            aria-hidden="true"
            className="border border-border-deco bg-surface p-1"
          >
            <div className="grid h-[110px] w-[88px] place-items-center border border-dashed border-border-control text-text-3">
              <BookOpen size={30} strokeWidth={1.5} />
            </div>
          </div>
          <h1 className="font-serif text-[28px] leading-[1.15] [text-wrap:balance]">
            This page has been closed
          </h1>
          <p className="text-[15px] leading-[1.55] text-text-2 [text-wrap:pretty]">
            The link may have expired, or its author revoked it. Ask whoever
            shared it for a new link.
          </p>
          <p className="text-[13.5px] text-text-3 [text-wrap:pretty]">
            If you copied this team earlier, your copy is still in your teams.
          </p>
          <div className="mt-1.5 flex flex-wrap justify-center gap-2">
            <Link href="/teams" className={cn(primaryClass, "px-[18px]")}>
              <PrimaryFrame />
              Open my teams
            </Link>
            <Link href="/teams" className={buttonClass("secondary")}>
              Build a team
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}

function Pending({ children }: { children: string }) {
  return (
    <div className="flex min-h-dvh flex-col ef-edition ef-public text-text">
      <Header />
      <main className="mx-auto w-full max-w-[1080px] flex-1 px-4 py-6 md:px-6">
        <p role="status" className="font-sans text-[14px] text-text-2">
          {children}
        </p>
        <div className="mt-4 h-10 w-64 animate-pulse rounded-md bg-skeleton motion-reduce:animate-none" />
        <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="aspect-[4/5] animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none"
            />
          ))}
        </div>
      </main>
    </div>
  );
}

function Problem({ children, retry }: { children: string; retry: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col ef-edition ef-public text-text">
      <Header />
      <main className="mx-auto w-full max-w-[640px] flex-1 px-4 py-8">
        <InlineNotice
          tone="warning"
          actions={<Button onClick={retry}>Try again</Button>}
        >
          {children}
        </InlineNotice>
      </main>
    </div>
  );
}

export function PublicTeamPage({
  reference,
  cloudTeams = false,
}: {
  reference: CatalogReference;
  /** Cloud teams are switched on for this deployment. */
  cloudTeams?: boolean;
}) {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => null,
  );
  const token = hash === null ? undefined : readShareToken(hash);
  const share = useQuery({
    queryKey: ["public-team-share", token],
    queryFn: ({ signal }) => resolveShare(token!, signal),
    enabled: Boolean(token),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const catalog = useQuery(catalogQuery(reference));
  if (hash === null) return <Pending>Opening shared team…</Pending>;
  if (!token || share.error instanceof Closed) return <Unavailable />;
  if (share.error instanceof Busy)
    return (
      <Problem retry={() => void share.refetch()}>
        {share.error.limited
          ? "Too many requests. Wait a minute, then try again."
          : "Shared teams are temporarily unavailable. Try again in a moment."}
      </Problem>
    );
  if (share.error)
    return (
      <Problem retry={() => void share.refetch()}>
        The team couldn’t be opened. Check your connection and try again.
      </Problem>
    );
  if (catalog.isError)
    return (
      <Problem retry={() => void catalog.refetch()}>
        The character catalog could not be loaded.
      </Problem>
    );
  if (!share.data || !catalog.data)
    return <Pending>Opening shared team…</Pending>;
  return (
    <Loaded
      token={token}
      share={share.data}
      catalog={catalog.data}
      cloudTeams={cloudTeams}
    />
  );
}

const noSubscribe = () => () => {};

function Loaded({
  token,
  share,
  catalog,
  cloudTeams,
}: {
  token: string;
  share: ResolvedTeam;
  catalog: Catalog;
  cloudTeams: boolean;
}) {
  const reduced = useReducedMotion() ?? false;
  const { session } = useAccountSession();
  const [copyOpen, setCopyOpen] = useState(false);
  const [returnClosed, setReturnClosed] = useState(false);
  const [closed, setClosed] = useState(false);
  // The command stays here, not in the dialog, so reopening it after an unknown outcome replays the same one.
  const held = useRef<HeldCopy | null>(null);
  const returnRaw = useSyncExternalStore(
    noSubscribe,
    () => window.sessionStorage.getItem(copyReturnKey),
    () => null,
  );
  // Back from signing in: show the destination choice again. Nothing was copied and nothing is copied until chosen.
  const returning =
    !returnClosed &&
    session.state === "signed-in" &&
    readCopyReturn({ getItem: () => returnRaw }) === token;
  const forms = useMemo(
    () => new Map(catalog.forms.map((form) => [form.id, form])),
    [catalog],
  );
  const view = useMemo(
    () => buildTeamView(share.projection, forms),
    [share.projection, forms],
  );
  const [notesOpen, setNotesOpen] = useState(true);
  const [strategyOpen, setStrategyOpen] = useState(true);
  const expiry = expiryLine(share.expiresAt);
  const rise = {
    initial: { opacity: 0, y: reduced ? 0 : 16 },
    animate: { opacity: 1, y: 0 },
    transition: t(reduced).dialogIn,
  };
  function closeCopy() {
    clearCopyReturn(window.sessionStorage);
    setReturnClosed(true);
    setCopyOpen(false);
  }
  if (closed) return <Unavailable />;
  return (
    <div className="flex min-h-dvh flex-col ef-edition ef-public text-text">
      <Header action />
      <div
        data-el={view.dominantElement}
        className="ef-stage relative isolate overflow-hidden border-b border-border"
      >
        <Lineup view={view} catalog={catalog} reduced={reduced} />
        <motion.div
          {...rise}
          className="relative -mt-9 hidden flex-col items-center gap-2.5 px-6 pb-9 pt-2 text-center md:flex"
        >
          {view.purpose && (
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.2em] text-gold-ink [overflow-wrap:anywhere]">
              {view.purpose}
            </p>
          )}
          <h1 className="max-w-[18ch] font-serif text-[42px] leading-[1.1] [overflow-wrap:anywhere] [text-wrap:balance] lg:text-[52px]">
            {view.name}
          </h1>
          <span
            aria-hidden="true"
            className="flex items-center gap-3 text-gold"
          >
            <span className="h-px w-[72px] bg-current" />
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1-2.1 7.4-2.1-7.4L2.5 12l7.4-2.1z" />
            </svg>
            <span className="h-px w-[72px] bg-current" />
          </span>
          <p className="font-sans text-[14px] text-text-2">
            A strategy from a traveller’s codex · {expiry} · read-only
          </p>
        </motion.div>
      </div>
      <main className="mx-auto flex w-full max-w-[1080px] flex-1 flex-col gap-5 px-3.5 pb-6 pt-[18px] md:gap-8 md:px-6 md:pb-7 md:pt-8">
        <motion.div {...rise} className="flex flex-col gap-1.5 md:hidden">
          {view.purpose && (
            <span className="inline-flex h-[26px] items-center self-start rounded-full border border-border-deco px-2.5 font-sans text-[12.5px] font-semibold text-gold-ink [overflow-wrap:anywhere]">
              {view.purpose}
            </span>
          )}
          <h1 className="font-serif text-[27px] leading-[1.12] [overflow-wrap:anywhere] [text-wrap:balance]">
            {view.name}
          </h1>
          <p className="font-sans text-[13.5px] text-text-2">
            {expiry} · read-only
          </p>
        </motion.div>
        <PublicSections
          view={view}
          catalog={catalog}
          notesOpen={notesOpen}
          strategyOpen={strategyOpen}
          onToggleNotes={() => setNotesOpen((open) => !open)}
          onToggleStrategy={() => setStrategyOpen((open) => !open)}
        />
        <p className="font-sans text-[13px] text-text-3">
          Read-only snapshot. Notes are the author’s own words; character
          references use the EdenForge catalog.
        </p>
        <PolicyFooter className="-mx-1.5" />
      </main>
      <div className="sticky bottom-0 z-[4] border-t border-border bg-plate px-3.5 pb-[calc(10px+var(--ef-safe-bottom))] pt-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-[960px] items-center gap-3">
          <p className="min-w-0 flex-1 font-sans text-[13px] text-text-2 [text-wrap:pretty]">
            <span className="min-[640px]:hidden">{expiry}</span>
            <span className="max-[639px]:hidden">
              Create an independent copy you can edit without changing the
              original team.
            </span>
          </p>
          <Button
            variant="primary"
            onClick={() => setCopyOpen(true)}
            className="h-12 shrink-0 px-5 text-[15.5px]"
            icon={<Copy size={16} aria-hidden="true" />}
          >
            Copy to my teams
          </Button>
        </div>
      </div>
      {(copyOpen || returning) && (
        <CopyDialog
          token={token}
          team={share.projection}
          cloudTeams={cloudTeams}
          heldRef={held}
          onClose={closeCopy}
          onUnavailable={() => {
            clearCopyReturn(window.sessionStorage);
            setClosed(true);
          }}
        />
      )}
    </div>
  );
}
