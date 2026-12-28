"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useReducer,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import {
  BookOpen,
  Check,
  CircleHelp,
  Hourglass,
  Lock,
  Search,
  X,
} from "lucide-react";
import { Symbol } from "../../components/brand/brand";
import { PortraitArt } from "../../components/codex/portrait";
import { Button, buttonClass } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { SegmentedControl } from "../../components/ui/fields";
import { SealedRegion, SharedViewSkeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { t } from "../../lib/motion";
import { AccountTrigger, useAccountSession } from "../account/account";
import { catalogQuery, type CatalogReference } from "../catalog/query";
import { PolicyFooter } from "../policy/report";
import type { Catalog } from "../catalog/schema";
import { charactersLine, CurrentTeam } from "./current-team";
import { statusLine } from "./format";
import { MosaicFace, mosaicGrid, MosaicKey } from "./mosaic";
import type { RenderBuilder } from "./contribution-handoff";
import { limits } from "./limits";
import {
  buildCollectionTiles,
  filterTiles,
  searchFrom,
  disclosureLegend,
  tileStep,
  type CollectionTile,
} from "./public-collection";
import { readRequestToken } from "./api";
import {
  InstallationUnavailable,
  RequestUnavailable,
  resolveRequest,
  TransportFailure,
  type OpenRequest,
  type PublicView,
} from "./public-request";
import {
  canRemember,
  clearRequestWelcome,
  readRequestWelcome,
  rememberRequestReturn,
  sessionStore,
} from "./public-return";
import { VideoCard } from "./video-card";

/**
 * Every way out of this page is a plain anchor, on purpose. A client-side transition keeps this document, and with it
 * this route's Content-Security-Policy, Referrer-Policy and zod settings; a full navigation gives the next page its own.
 * (The same holds in reverse for entering this page: nothing in the application navigates to it on the client.)
 */
function HardLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a href={href} className={className}>
      {children}
    </a>
  );
}

const subscribe = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
};

/** Everything private to the request is held by this query alone: memory only, dropped when the page goes. */
function useRequest(token: string | null | undefined) {
  // The cache key is an opaque id per link, so the capability is not part of any key.
  const key = useMemo(() => crypto.randomUUID(), [token]); // eslint-disable-line react-hooks/exhaustive-deps
  return useQuery({
    queryKey: ["strategy-public-request", key],
    queryFn: ({ signal }) => resolveRequest(token!, signal),
    enabled: Boolean(token),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

function Header({ action }: { action?: boolean }) {
  return (
    <header className="sticky top-0 z-10 flex h-[calc(52px+var(--ef-safe-top))] items-center gap-2 min-[360px]:gap-2.5 border-b border-border bg-plate px-4 pt-[var(--ef-safe-top)] backdrop-blur-md">
      <Symbol size={24} gold />
      <span className="font-serif text-[19px] tracking-[0.01em]">
        EdenForge
      </span>
      <span className="min-w-0 truncate whitespace-nowrap font-sans text-[12.5px] text-text-3 max-[479px]:hidden">
        Request
      </span>
      <span className="flex-1" />
      {action && (
        <HardLink
          href="/"
          className="inline-flex h-11 items-center whitespace-nowrap rounded-md px-2 font-serif text-[13px] font-medium text-gold-ink hover:underline hover:underline-offset-2"
        >
          Open EdenForge
        </HardLink>
      )}
      <span className="shrink-0">
        <AccountTrigger compact />
      </span>
    </header>
  );
}

export type PageState =
  | "loading"
  | "open"
  | "closed"
  | "expired"
  | "unavailable"
  | "installation"
  | "error"
  | "contributing";

export function Page({
  state,
  action,
  children,
}: {
  state: PageState;
  action?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-public-state={state}
      className="flex min-h-dvh flex-col ef-edition ef-public text-text"
    >
      <Header action={action} />
      {children}
    </div>
  );
}

/** Moves focus to the heading once, when a state first appears and nothing else holds focus. */
function useHeadingFocus() {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus();
  }, []);
  return ref;
}

function Pending({ children }: { children: string }) {
  return (
    <Page state="loading">
      <main className="flex flex-1 flex-col">
        <SharedViewSkeleton message={children} />
      </main>
    </Page>
  );
}

function Centered({
  state,
  icon,
  title,
  children,
  eyebrow,
  actions,
}: {
  state: PageState;
  icon: ReactNode;
  title: string;
  children: ReactNode;
  eyebrow?: string;
  actions?: ReactNode;
}) {
  const heading = useHeadingFocus();
  return (
    <Page state={state}>
      <main className="grid flex-1 place-items-center px-5 py-8">
        <div className="flex w-full max-w-[460px] flex-col items-center gap-3.5 text-center">
          <div
            aria-hidden="true"
            className="border border-border-deco bg-surface p-1"
          >
            <div className="grid h-[110px] w-[88px] place-items-center border border-dashed border-border-control text-text-3">
              {icon}
            </div>
          </div>
          {eyebrow && (
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.2em] text-gold-ink">
              {eyebrow}
            </p>
          )}
          <h1
            ref={heading}
            tabIndex={-1}
            className="font-serif text-[28px] leading-[1.15] [overflow-wrap:anywhere] [text-wrap:balance] focus:outline-none"
          >
            {title}
          </h1>
          <div className="flex flex-col gap-2 text-[15px] leading-[1.55] text-text-2 [text-wrap:pretty]">
            {children}
          </div>
          {actions && (
            <div className="mt-1.5 flex flex-wrap justify-center gap-2">
              {actions}
            </div>
          )}
        </div>
      </main>
    </Page>
  );
}

const openLinks = (
  <HardLink href="/" className={buttonClass("secondary")}>
    Open EdenForge
  </HardLink>
);

/**
 * One page for a missing, malformed, replaced, revoked, deleted or unknown link: nothing tells them apart. It says only
 * that this request isn't available. A request its author closed, or one that reached its end, is a different state with
 * its own page, so nothing here implies "closed".
 */
function Unavailable() {
  return (
    <Centered
      state="unavailable"
      icon={<BookOpen size={30} strokeWidth={1.5} />}
      title="This request isn’t available"
      actions={openLinks}
    >
      <p>
        The link may be incorrect, or its author may have replaced or removed
        it. Ask whoever shared it for a new link.
      </p>
    </Centered>
  );
}

/** The installation, not the link, is unavailable: the visitor is told to come back, not that the link is bad. */
function InstallationNotice() {
  return (
    <Centered
      state="installation"
      icon={<Hourglass size={30} strokeWidth={1.5} />}
      title="Requests are unavailable right now"
      actions={
        <HardLink href="/" className={buttonClass("secondary")}>
          Open EdenForge
        </HardLink>
      }
    >
      <p>
        EdenForge isn’t accepting request links at the moment. Your link has not
        been changed. Try again later.
      </p>
    </Centered>
  );
}

function Problem({ children, retry }: { children: string; retry: () => void }) {
  return (
    <Page state="error">
      <main className="mx-auto w-full max-w-[640px] flex-1 px-4 py-8">
        <InlineNotice
          tone="warning"
          actions={<Button onClick={retry}>Try again</Button>}
        >
          {children}
        </InlineNotice>
      </main>
    </Page>
  );
}

/** Closed and expired requests show their title and a sentence, nothing else: no collection, videos or people. */
function Ended({
  status,
  title,
}: {
  status: "closed" | "expired";
  title: string;
}) {
  return (
    <Centered
      state={status}
      icon={
        status === "expired" ? (
          <Hourglass size={30} strokeWidth={1.5} />
        ) : (
          <Lock size={30} strokeWidth={1.5} />
        )
      }
      eyebrow="A request for help"
      title={title}
      actions={openLinks}
    >
      <p>
        {status === "closed"
          ? "The traveller who asked has closed this request. It isn’t accepting new proposals. Ask whoever shared it if they can send a new link."
          : "This request reached its end date and isn’t accepting new proposals. Ask whoever shared it if they can send a new link."}
      </p>
      <p className="text-[13.5px] text-text-3">
        Characters and videos are no longer shown.
      </p>
    </Centered>
  );
}

export function PublicRequestPage({
  reference,
  signInAvailable = false,
  renderBuilder,
}: {
  reference: CatalogReference;
  /** Account sign-in is configured for this deployment. */
  signInAvailable?: boolean;
  /** Supplied by the contextual builder (P7); without it contributing is reported as not available yet. */
  renderBuilder?: RenderBuilder;
}) {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => null,
  );
  const token = hash === null ? undefined : readRequestToken(hash);
  const share = useRequest(token);
  const open = share.data?.status === "open";
  // Request-specific material is never downloaded unless the request is open, so the catalog waits for it.
  const catalog = useQuery({ ...catalogQuery(reference), enabled: open });
  if (hash === null) return <Pending>Opening request…</Pending>;
  if (!token) return <Unavailable />;
  const error = share.error;
  if (error instanceof RequestUnavailable) return <Unavailable />;
  if (error instanceof InstallationUnavailable) return <InstallationNotice />;
  if (error instanceof TransportFailure)
    return (
      <Problem retry={() => void share.refetch()}>
        {error.limited
          ? "Too many requests. Wait a minute, then try again."
          : "The request couldn’t be opened. Check your connection and try again."}
      </Problem>
    );
  if (error && !(error instanceof DOMException))
    return (
      <Problem retry={() => void share.refetch()}>
        The request couldn’t be opened. Try again in a moment.
      </Problem>
    );
  if (!share.data) return <Pending>Opening request…</Pending>;
  const view: PublicView = share.data;
  if (view.status !== "open")
    return <Ended status={view.status} title={view.title} />;
  return (
    <OpenView
      key={token}
      token={token}
      view={view}
      catalog={catalog.data}
      catalogFailed={catalog.isError}
      retryCatalog={() => void catalog.refetch()}
      signInAvailable={signInAvailable}
      renderBuilder={renderBuilder}
    />
  );
}

function Section({
  title,
  children,
  id,
}: {
  title: string;
  children: ReactNode;
  id: string;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2
        id={id}
        className="font-serif text-[22px] leading-tight [text-wrap:balance]"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function Legend({ items }: { items: ReturnType<typeof disclosureLegend> }) {
  return (
    <ul
      aria-label="What the requester chose to show"
      className="flex flex-wrap gap-1.5 font-sans"
    >
      {items.map((item) => (
        <li
          key={item.key}
          className={cn(
            "inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 font-sans text-[12.5px] font-medium",
            item.shown
              ? "border-transparent bg-success-tint text-success"
              : "border-border text-text-2",
          )}
        >
          {item.shown ? (
            <Check size={13} strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <CircleHelp size={13} strokeWidth={1.8} aria-hidden="true" />
          )}
          {item.label} {item.shown ? "shown" : "unknown"}
        </li>
      ))}
    </ul>
  );
}

function Tile({ tile }: { tile: CollectionTile }) {
  return (
    <li
      aria-label={tile.label}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-2 [contain-intrinsic-size:auto_250px] [content-visibility:auto]"
    >
      <PortraitArt
        name={tile.name}
        element={tile.element}
        src={tile.portrait}
        initialSize={44}
        glyphSize={18}
      />
      <div aria-hidden="true" className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <b className="font-serif text-[14px] font-semibold leading-tight [overflow-wrap:anywhere]">
          {tile.name}
        </b>
        <span className="font-sans text-[12.5px] leading-tight text-text-3 [overflow-wrap:anywhere]">
          {tile.detail}
        </span>
        <span className="font-sans text-[12.5px] text-text-2">
          {tile.awakening}
        </span>
        <span className="font-sans text-[12.5px] text-text-2">
          {tile.rarity} · {tile.points}
        </span>
      </div>
    </li>
  );
}

function MosaicTile({ tile }: { tile: CollectionTile }) {
  return (
    <li
      aria-label={tile.label}
      title={`${tile.name}, ${tile.detail}`}
      className="flex min-w-0 overflow-hidden rounded-md border border-border bg-surface [contain-intrinsic-size:auto_124px] [content-visibility:auto]"
    >
      <MosaicFace
        name={tile.name}
        element={tile.element}
        src={tile.portrait}
        style={tile.style}
        badges={tile.badges}
      />
    </li>
  );
}

function Collection({
  request,
  catalog,
  failed,
  retry,
}: {
  request: OpenRequest;
  catalog: Catalog | undefined;
  failed: boolean;
  retry: () => void;
}) {
  const headingId = useId();
  const [view, setView] = useState<"mosaic" | "details">("mosaic");
  const [shown, setShown] = useState<number>(tileStep.mosaic);
  const [search, setSearch] = useState("");
  const [element, setElement] = useState("");
  const { characters } = request.snapshot;
  const tiles = useMemo(
    () => (catalog ? buildCollectionTiles(request.snapshot, catalog) : null),
    [request.snapshot, catalog],
  );
  const count = request.snapshot.forms.length;
  const visible = useMemo(
    () => (tiles ? filterTiles(tiles, search, element) : null),
    [tiles, search, element],
  );
  const elements = useMemo(
    () =>
      [...new Set(tiles?.flatMap((tile) => tile.element ?? []) ?? [])].sort(),
    [tiles],
  );
  return (
    <Section id={headingId} title={`Characters shared with you · ${count}`}>
      {characters && count > 0 && (
        <p className="font-sans text-[15px] font-semibold text-text">
          {charactersLine[characters]}
        </p>
      )}
      <Legend items={disclosureLegend(request.snapshot)} />
      <p className="font-sans text-[13px] text-text-3">
        Only forms the requester shared as owned are listed. Anything not marked
        as shown is unknown, not “no”.
      </p>
      {count === 0 ? (
        <InlineNotice tone="info" live={false}>
          The requester hasn’t shared any characters.
        </InlineNotice>
      ) : failed ? (
        <InlineNotice
          tone="warning"
          actions={<Button onClick={retry}>Try again</Button>}
        >
          The character catalog could not be loaded.
        </InlineNotice>
      ) : !tiles ? (
        <SealedRegion message="Loading characters…" />
      ) : (
        <>
          {count >= searchFrom && (
            <div className="flex max-w-[560px] flex-wrap gap-2">
              <label
                data-target-ok
                className="ef-field flex h-11 min-w-0 flex-[1_1_13rem] items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:border-focus"
              >
                <Search size={18} aria-hidden="true" className="shrink-0" />
                <input
                  type="search"
                  aria-label="Search the shared characters"
                  placeholder="Search by name, style or alias"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setShown(tileStep[view]);
                  }}
                  className="h-full min-w-0 flex-1 rounded-sm border-0 bg-transparent font-sans text-[15px] text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-search-cancel-button]:hidden"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearch("")}
                    className="grid size-11 shrink-0 place-items-center rounded-sm text-text-2 hover:bg-secondary"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </label>
              {elements.length > 1 && (
                <select
                  aria-label="Filter by element"
                  value={element}
                  onChange={(event) => {
                    setElement(event.target.value);
                    setShown(tileStep[view]);
                  }}
                  className="h-11 min-w-0 flex-[1_1_8rem] rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  <option value="">All elements</option>
                  {elements.map((name) => (
                    <option key={name} value={name}>
                      {name.charAt(0).toUpperCase() + name.slice(1)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            {view === "mosaic" ? (
              <MosaicKey disclosure={request.snapshot.disclosure} />
            ) : (
              <span />
            )}
            <SegmentedControl
              label="How the characters are shown"
              value={view}
              height={44}
              className="min-w-[15rem]"
              onChange={(next) => {
                setView(next);
                setShown(tileStep[next]);
              }}
              options={[
                { value: "mosaic", label: "Mosaic" },
                { value: "details", label: "Details" },
              ]}
            />
          </div>
          {visible && (search.trim() || element) && (
            <p role="status" className="font-sans text-[13px] text-text-3">
              {visible.length} of {tiles.length} match
            </p>
          )}
          {visible && visible.length === 0 && (
            <p className="rounded-md border border-dashed border-border-control p-4 text-center font-sans text-[14px] text-text-2">
              No shared character matches. A form that isn’t listed says nothing
              about whether the requester owns it.
            </p>
          )}
          <ul
            aria-label="Shared characters"
            className={
              view === "mosaic"
                ? mosaicGrid
                : "grid grid-cols-2 gap-2.5 min-[560px]:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
            }
          >
            {(visible ?? tiles)
              .slice(0, shown)
              .map((tile) =>
                view === "mosaic" ? (
                  <MosaicTile key={tile.formId} tile={tile} />
                ) : (
                  <Tile key={tile.formId} tile={tile} />
                ),
              )}
          </ul>
          {shown < (visible ?? tiles).length && (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => setShown((n) => n + tileStep[view])}>
                Show more characters
              </Button>
              <span role="status" className="font-sans text-[13px] text-text-3">
                Showing {Math.min(shown, (visible ?? tiles).length)} of{" "}
                {(visible ?? tiles).length}
              </span>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function OpenView({
  token,
  view,
  catalog,
  catalogFailed,
  retryCatalog,
  signInAvailable,
  renderBuilder,
}: {
  token: string;
  view: Extract<PublicView, { status: "open" }>;
  catalog: Catalog | undefined;
  catalogFailed: boolean;
  retryCatalog: () => void;
  signInAvailable: boolean;
  renderBuilder?: RenderBuilder;
}) {
  const { request, constraints } = view;
  const reduced = useReducedMotion() ?? false;
  const { session, openAccountFor } = useAccountSession();
  const heading = useHeadingFocus();
  const account = session.state === "signed-in" ? session.account.id : null;
  // What the visitor started belongs to one account and one request. It is retired, not hidden, the moment either
  // changes, the session ends or the view goes away (the view is keyed by the capability, so a different request is a
  // different instance): an earlier account or request can never regain it, and the builder is only ever shown again
  // after another explicit action.
  const [started, setStarted] = useState<{
    account: string;
    request: string;
  } | null>(null);
  // The "not available yet" notice is the same kind of state.
  const [notReady, setNotReady] = useState<string | null>(null);
  if (
    started &&
    (started.account !== account || started.request !== request.id)
  )
    setStarted(null);
  if (notReady !== null && notReady !== account) setNotReady(null);
  const contributing = started;
  // The way back from signing in, read once. The provider leaves a two-minute note; the page reads it here (a pure read)
  // and removes it in an effect, so it can say "welcome back" once and never again.
  const [welcome] = useState(
    () => readRequestWelcome(sessionStore()) === token,
  );
  useEffect(() => {
    if (welcome) clearRequestWelcome(sessionStore());
  }, [welcome]);
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const [cannotRemember, setCannotRemember] = useState(false);
  // Back from signing in. Nothing was sent, and nothing is sent until the visitor chooses to contribute.
  const returning = welcome && !welcomeDismissed && account !== null;
  // Players are removed whenever the document is hidden or restored from the back/forward cache, so a page that comes
  // back never shows a player that was playing and never resumes one: playing needs a new explicit Play.
  const [playerEpoch, resetPlayers] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const hide = () => flushSync(resetPlayers);
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) resetPlayers();
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, []);
  const rise = {
    initial: { opacity: 0, y: reduced ? 0 : 16 },
    animate: { opacity: 1, y: 0 },
    transition: t(reduced).dialogIn,
  };

  if (contributing && renderBuilder) {
    const builder = renderBuilder({
      account: contributing.account,
      token,
      request,
      constraints,
      exit: () => setStarted(null),
    });
    if (builder) return <>{builder}</>;
  }

  function signIn() {
    // Whether the way back can be kept is known before the visitor leaves; the marker itself is written only if a
    // provider is chosen, so cancelling the dialog leaves nothing behind. The capability stays out of every URL.
    setCannotRemember(!canRemember(sessionStore()));
    openAccountFor(() => {
      rememberRequestReturn(sessionStore(), token);
    });
  }
  function begin() {
    if (account === null) return;
    setWelcomeDismissed(true);
    if (renderBuilder) setStarted({ account, request: request.id });
    else setNotReady(account);
  }

  const name = session.state === "signed-in" ? session.account.name : "";
  const message =
    session.state === "loading"
      ? "Checking your account…"
      : account !== null
        ? `${name ? `Signed in as ${name}. ` : ""}Your proposal is private to the requester.`
        : !signInAvailable
          ? "Sign-in isn’t available here, so proposals can’t be sent."
          : session.state === "expired"
            ? "Your session ended. Sign in again to propose a team."
            : session.state === "offline" || session.state === "unavailable"
              ? "We couldn’t check your account. You can still read this request."
              : "Sign in to propose a team. It’s free.";

  return (
    <Page state="open" action>
      <div className="ef-band relative isolate overflow-hidden border-b border-border">
        <motion.div
          {...rise}
          className="relative flex flex-col items-center gap-2.5 px-5 pb-8 pt-9 text-center md:pb-10 md:pt-12"
        >
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.2em] text-gold-ink">
            A request for help
          </p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="max-w-[22ch] font-serif text-[30px] leading-[1.12] [overflow-wrap:anywhere] [text-wrap:balance] focus:outline-none md:text-[44px]"
          >
            {request.title}
          </h1>
          <span
            aria-hidden="true"
            className="flex items-center gap-3 text-gold"
          >
            <span className="h-px w-14 bg-current md:w-[72px]" />
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1-2.1 7.4-2.1-7.4L2.5 12l7.4-2.1z" />
            </svg>
            <span className="h-px w-14 bg-current md:w-[72px]" />
          </span>
          <p className="font-sans text-[14px] text-text-2">
            {statusLine("open", request.expiresAt)}
          </p>
          {account === null && signInAvailable && (
            <p className="max-w-[46ch] font-sans text-[13.5px] text-text-3 [text-wrap:pretty]">
              Browse their collection, then sign in to build and send a team.
              Only the requester can read it, and you can edit or withdraw it
              later.
            </p>
          )}
        </motion.div>
      </div>
      <main className="mx-auto flex w-full max-w-[1080px] flex-1 flex-col gap-8 px-3.5 pb-8 pt-6 md:px-6 md:pt-8">
        {returning && (
          <InlineNotice
            tone="info"
            title="Welcome back"
            onDismiss={() => setWelcomeDismissed(true)}
          >
            You’re signed in. Nothing has been sent. Choose Start contributing
            when you’re ready.
          </InlineNotice>
        )}
        <Section id="challenge" title="The challenge">
          <p className="max-w-[68ch] whitespace-pre-line font-sans text-[16px] leading-[1.6] text-text [overflow-wrap:anywhere]">
            {request.description}
          </p>
          {constraints.length > 0 && (
            <ul className="m-0 max-w-[68ch] list-disc pl-5 font-sans text-[15px] leading-[1.7] text-text-2 [overflow-wrap:anywhere]">
              {constraints.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
        </Section>
        {request.snapshot.team && (
          <Section id="team" title="The team they use now">
            {catalog ? (
              <CurrentTeam team={request.snapshot.team} catalog={catalog} />
            ) : catalogFailed ? (
              // The collection below explains the failure and offers the retry.
              <p className="font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
                {request.snapshot.team.name}
              </p>
            ) : (
              <SealedRegion message="Loading their team…" />
            )}
          </Section>
        )}
        <Collection
          request={request}
          catalog={catalog}
          failed={catalogFailed}
          retry={retryCatalog}
        />
        {request.videos.length > 0 && (
          <Section
            id="videos"
            title={`Videos · ${Math.min(request.videos.length, limits.videos)}`}
          >
            <div className="flex max-w-[760px] flex-col gap-3">
              {request.videos.slice(0, limits.videos).map((video, index) => (
                // Positional keys are enough: the list is fixed for the life of this resolved request.
                <VideoCard
                  key={`${playerEpoch}-${index}`}
                  video={video}
                  label={`Video ${index + 1}`}
                />
              ))}
            </div>
          </Section>
        )}
        <PolicyFooter className="-mx-1.5" />
      </main>
      <div className="sticky bottom-0 z-[4] border-t border-border bg-plate px-3.5 pb-[calc(10px+var(--ef-safe-bottom))] pt-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-[960px] flex-wrap items-center gap-x-3 gap-y-2">
          <p
            role="status"
            className="min-w-[min(100%,14rem)] flex-1 font-sans text-[13.5px] text-text-2 [text-wrap:pretty]"
          >
            {message}
          </p>
          {account !== null ? (
            <Button
              variant="primary"
              onClick={begin}
              className="h-12 shrink-0 px-5 text-[15.5px]"
            >
              Start contributing
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={signIn}
              disabled={!signInAvailable || session.state === "loading"}
              className="h-12 shrink-0 px-5 text-[15.5px]"
            >
              Sign in to contribute
            </Button>
          )}
        </div>
        {cannotRemember && account === null && (
          <div className="mx-auto mt-2 max-w-[960px]">
            <InlineNotice
              tone="info"
              onDismiss={() => setCannotRemember(false)}
            >
              This browser won’t let EdenForge remember this page while you sign
              in. After signing in, open the link again.
            </InlineNotice>
          </div>
        )}
        {notReady !== null && notReady === account && (
          <div className="mx-auto mt-2 max-w-[960px]">
            <InlineNotice
              tone="info"
              title="Contributing isn’t available yet"
              onDismiss={() => setNotReady(null)}
            >
              The team builder for proposals is coming soon. Nothing was sent
              and nothing from your collection has been shared.
            </InlineNotice>
          </div>
        )}
      </div>
    </Page>
  );
}
