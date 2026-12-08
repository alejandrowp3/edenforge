"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Image from "next/image";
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
import { catalogQuery, type CatalogReference } from "../catalog/query";
import { renditionSource } from "../catalog/portrait";
import type { Catalog } from "../catalog/schema";
import { readShareToken, resolvedTeamSchema, type ResolvedTeam } from "./api";
import { expiryLine } from "./format";
import { PublicSections } from "./team-view";
import { buildTeamView } from "./view";

const subscribe = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
};

class Closed extends Error {}
class Busy extends Error {
  constructor(readonly limited: boolean) {
    super("busy");
  }
}

/** The fragment never reaches the server on page load; the token is sent only by this explicit POST. */
async function resolve(
  token: string,
  signal: AbortSignal,
): Promise<ResolvedTeam> {
  const response = await fetch("/api/team-shares/resolve", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });
  if (response.status === 404) throw new Closed();
  if (!response.ok) throw new Busy(response.status === 429);
  const parsed = resolvedTeamSchema.safeParse(await response.json());
  // A snapshot this build cannot read is treated like any other unavailable link.
  if (!parsed.success) throw new Closed();
  return parsed.data;
}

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
    <div className="flex min-h-dvh flex-col ef-canvas text-text">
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
    <div className="flex min-h-dvh flex-col ef-canvas text-text">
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
    <div className="flex min-h-dvh flex-col ef-canvas text-text">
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

export function PublicTeamPage({ reference }: { reference: CatalogReference }) {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => null,
  );
  const token = hash === null ? undefined : readShareToken(hash);
  const share = useQuery({
    queryKey: ["public-team-share", token],
    queryFn: ({ signal }) => resolve(token!, signal),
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
  return <Loaded share={share.data} catalog={catalog.data} />;
}

/** The formation as cut-outs standing on the elemental stage; the centre two stand a little taller. */
function Lineup({
  view,
  catalog,
  reduced,
}: {
  view: ReturnType<typeof buildTeamView>;
  catalog: Catalog;
  reduced: boolean;
}) {
  const standing = view.front.filter((slot) => slot.form);
  if (standing.length === 0) return <div className="h-14" />;
  return (
    <div
      aria-hidden="true"
      className="relative flex h-[250px] items-end justify-center px-4 pt-4 md:h-[400px] md:pt-6"
    >
      <svg
        viewBox="0 0 100 50"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full text-white opacity-40"
      >
        <circle
          cx="50"
          cy="52"
          r="46"
          fill="none"
          stroke="currentColor"
          strokeWidth=".2"
        />
        <circle
          cx="50"
          cy="52"
          r="34"
          fill="none"
          stroke="currentColor"
          strokeWidth=".18"
          strokeDasharray="1 2"
        />
      </svg>
      {standing.map((slot, index) => {
        const centre = standing.length > 2 && (index === 1 || index === 2);
        const src = renditionSource(slot.form!, catalog, "artwork");
        return src ? (
          <motion.span
            key={slot.position}
            initial={{ opacity: 0, y: reduced ? 0 : 28, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: centre ? 1 : 0.9 }}
            transition={{
              ...t(reduced).dialogIn,
              delay: reduced ? 0 : index * 0.07,
            }}
            className="relative -mx-9 block aspect-square h-full origin-bottom md:-mx-[84px]"
            style={{ zIndex: centre ? 3 : 2 }}
          >
            <Image
              src={src}
              unoptimized
              width={480}
              height={640}
              alt=""
              decoding="async"
              className="size-full object-contain object-bottom drop-shadow-[0_10px_16px_rgba(0,0,0,.28)]"
            />
          </motion.span>
        ) : null;
      })}
    </div>
  );
}

function Loaded({ share, catalog }: { share: ResolvedTeam; catalog: Catalog }) {
  const reduced = useReducedMotion() ?? false;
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
  return (
    <div className="flex min-h-dvh flex-col ef-canvas text-text">
      <Header action />
      <div
        data-el={view.dominantElement}
        className="ef-stage relative isolate overflow-hidden border-b border-border"
      >
        <Lineup view={view} catalog={catalog} reduced={reduced} />
        <motion.div
          {...rise}
          className="relative hidden flex-col items-center gap-2.5 bg-gradient-to-t from-canvas from-55% via-canvas/85 to-transparent px-6 pb-9 pt-24 text-center md:flex"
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
      </main>
      <div className="sticky bottom-0 z-[4] border-t border-border bg-plate px-3.5 pb-[calc(10px+var(--ef-safe-bottom))] pt-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-[960px] items-center gap-3">
          <p className="min-w-0 flex-1 font-sans text-[13px] text-text-2 [text-wrap:pretty]">
            <span className="min-[640px]:hidden">Copying is coming soon.</span>
            <span className="max-[639px]:hidden">
              Copying this team to your own teams is coming soon.
            </span>
          </p>
          <Button
            variant="primary"
            disabled
            className="h-12 shrink-0 px-5 text-[15.5px]"
            icon={<Copy size={16} aria-hidden="true" />}
          >
            Copy to my teams
          </Button>
        </div>
      </div>
    </div>
  );
}
