"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useReducer,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Hourglass, Lock } from "lucide-react";
import { Symbol } from "../../components/brand/brand";
import { PortraitArt } from "../../components/codex/portrait";
import { Button, buttonClass } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { SealedRegion, SharedViewSkeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { AccountTrigger, useAccountSession } from "../account/account";
import { catalogQuery, type CatalogReference } from "../catalog/query";
import { PolicyFooter } from "../policy/report";
import type { Catalog, Form } from "../catalog/schema";
import type { Position } from "../team-builder/model";
import { positionLabels } from "../team-builder/picks";
import { CurrentTeam } from "./current-team";
import { statusLine } from "./format";
import { MosaicKey } from "./mosaic";
import {
  affectedSelections,
  draftReducer,
  filledCount,
  tap,
  trade,
  type DraftAction,
} from "./builder/draft";
import { formView, type FormView } from "./builder/present";
import { indexSnapshot } from "./builder/snapshot-index";
import type { RenderBuilder } from "./contribution-handoff";
import { gearOf } from "./gear";
import { GearSection } from "./gear-section";
import { guestGearProblem, linkedGear } from "./guest-client";
import { loadGuestCheck, useGuestTeam } from "./guest-team";
import { limits } from "./limits";
import { pickerTiles, type CollectionTile } from "./public-collection";
import {
  besideCharacters,
  CharacterPicker,
  shortName,
  TeamStrip,
  useSameTap,
} from "./quick-team";
import { useRequestDraft } from "./request-draft";
import { TeamPanel, type Way } from "./team-panel";
import { readRequestToken } from "./api";
import {
  InstallationUnavailable,
  RequestUnavailable,
  resolveRequest,
  TransportFailure,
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
    <header className="z-10 flex h-[calc(52px+var(--ef-safe-top))] items-center gap-2 min-[360px]:gap-2.5 border-b border-border bg-plate px-4 pt-[var(--ef-safe-top)] backdrop-blur-md lg:sticky lg:top-0">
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
      reread={() => void share.refetch()}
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
        tabIndex={-1}
        className="scroll-mt-[calc(68px+var(--ef-safe-top))] font-serif text-[21px] font-semibold leading-tight [text-wrap:balance] focus:outline-none"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Moves to a part further down. Never an anchor: the address holds the link's capability. */
function show(id: string) {
  const heading = document.getElementById(id);
  heading?.scrollIntoView();
  heading?.focus({ preventScroll: true });
}
const jumpClass =
  "h-11 px-0 font-sans text-[14px] font-medium tracking-normal underline underline-offset-[3px] hover:bg-transparent";

/** What they need, in about three lines, so the characters are on the first screen. The rest is one press away. */
function Challenge({
  description,
  constraints,
  videos,
}: {
  description: string;
  constraints: readonly string[];
  videos: number;
}) {
  const [open, setOpen] = useState(false);
  const long =
    description.length > 150 ||
    description.split("\n").length > 3 ||
    constraints.length > 2;
  return (
    <div className="flex flex-col gap-1.5 font-sans">
      <p
        className={cn(
          "max-w-[62ch] whitespace-pre-line text-[15px] leading-[1.45] text-text-2 [overflow-wrap:anywhere] md:text-[16px]",
          !open && "line-clamp-3",
        )}
      >
        {open ? description : description.replace(/\n\s*\n/g, "\n")}
      </p>
      {constraints.length > 0 && (
        <ul
          aria-label="Their rules"
          className="m-0 max-w-[62ch] list-disc pl-5 text-[15px] leading-[1.45] text-text [overflow-wrap:anywhere]"
        >
          {(open ? constraints : constraints.slice(0, 2)).map((rule, i) => (
            <li key={i}>
              {/* Clamped inside the item: a clamped item would lose its bullet. */}
              <span className={open ? undefined : "line-clamp-2"}>{rule}</span>
            </li>
          ))}
        </ul>
      )}
      {(long || videos > 0) && (
        <div className="-my-1.5 flex flex-wrap gap-x-5">
          {long && (
            <Button
              variant="tertiary"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className={jumpClass}
            >
              {open
                ? "Show less"
                : constraints.length > 2
                  ? `Read more and all ${constraints.length} rules`
                  : "Read more"}
            </Button>
          )}
          {videos > 0 && (
            <Button
              variant="tertiary"
              onClick={() => show("videos")}
              className={jumpClass}
            >
              {videos === 1 ? "Their video" : `Their ${videos} videos`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function OpenView({
  token,
  view,
  catalog,
  catalogFailed,
  retryCatalog,
  reread,
  signInAvailable,
  renderBuilder,
}: {
  token: string;
  view: Extract<PublicView, { status: "open" }>;
  catalog: Catalog | undefined;
  catalogFailed: boolean;
  retryCatalog: () => void;
  /** Read the request again: what they share changed while this page was open. */
  reread: () => void;
  signInAvailable: boolean;
  renderBuilder?: RenderBuilder;
}) {
  const { request, constraints } = view;
  const { session, openAccountFor } = useAccountSession();
  const heading = useHeadingFocus();
  const account = session.state === "signed-in" ? session.account.id : null;
  const guest = account === null && session.state !== "loading";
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
  // Back from signing in. Nothing was sent, and nothing is sent until the visitor chooses to.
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

  const index = useMemo(
    () => indexSnapshot(request.snapshot, request.snapshotVersion),
    [request.snapshot, request.snapshotVersion],
  );
  const forms = useMemo(
    () => new Map<string, Form>(catalog?.forms.map((f) => [f.id, f]) ?? []),
    [catalog],
  );
  const tiles = useMemo(() => {
    if (!catalog) return null;
    const { theirs, others } = pickerTiles(request.snapshot, catalog, index);
    // Without a list of theirs there is nobody outside it: the whole game, starting with the team they use.
    return index.ids.length > 0
      ? { theirs, others }
      : { theirs: [], others: [...theirs, ...others] };
  }, [request.snapshot, catalog, index]);
  // The same rule the full builder follows: only their characters when they asked for that and shared some.
  const only = index.characters === "owned" && index.ids.length > 0;

  const picks = useRequestDraft(
    request.id,
    request.snapshotVersion,
    session.state === "loading" ? undefined : account,
  );
  const { draft } = picks;
  const sent = useGuestTeam({ request, token, active: guest });
  /** The guest has picks of their own that they have not sent, even if a team of theirs is already with the requester. */
  const [changing, setChanging] = useState(picks.resumed);
  const settled = guest && sent.team !== null && !changing;
  const slots = settled && sent.team ? sent.team.slots : draft.slots;
  const filled = filledCount({ ...draft, slots });
  const views = useMemo(() => {
    const map = new Map<string, FormView>();
    for (const formId of slots)
      if (formId) map.set(formId, formView(formId, forms, catalog));
    return map;
  }, [slots, forms, catalog]);
  const theirTeam = request.snapshot.team?.slots.flatMap(
    ({ assignment }) => assignment?.formId ?? [],
  );

  // On a phone the characters and the team are two screens; on a computer they sit side by side and `step` is unused.
  const [step, setStep] = useState<"pick" | "send">("pick");
  const panel = useRef<HTMLHeadingElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const pick = useRef<HTMLHeadingElement>(null);
  const scrolled = useRef(0);
  function turn(to: "pick" | "send") {
    if (to === step) return;
    if (to === "send") scrolled.current = window.scrollY;
    flushSync(() => {
      setStep(to);
      setSaid("");
      setHeld(null);
    });
    window.scrollTo(0, to === "send" ? 0 : scrolled.current);
    (to === "send" ? panel : next).current?.focus({ preventScroll: true });
  }
  const [said, setSaid] = useState("");
  /** The position that was pressed: the next press on another one trades the two, and the next character goes there. */
  const [pressed, setHeld] = useState<Position | null>(null);
  const held = settled ? null : pressed;
  // It points at a position of one account's picks, so it goes with them.
  const [heldBy, setHeldBy] = useState(account);
  if (heldBy !== account) {
    setHeldBy(account);
    setHeld(null);
  }
  const sameTap = useSameTap();
  const who = (formId: string) => shortName(formView(formId, forms, catalog));
  const place = (position: Position) => positionLabels[position];
  const status =
    held !== null
      ? slots[held]
        ? `${who(slots[held])}: tap a new place, or a replacement.`
        : `${place(held)}: pick who goes there.`
      : sent.checking
        ? "Looking for the team you sent…"
        : filled === 0
          ? said || "Tap up to 6 characters"
          : `${filled} of 6${said ? ` · ${said}` : " picked"}`;

  function edit(action: DraftAction) {
    setChanging(true);
    return picks.edit(action);
  }
  /** Changing a team that was already sent starts from what they have, not from what was left on this device. */
  function base() {
    if (!settled || !sent.team) return draft;
    return edit({
      type: "replace",
      draft: {
        ...draft,
        slots: sent.team.slots,
        explanation: sent.team.note,
        gear: sent.team.gear,
      },
    });
  }
  /** Answers whether the character has its place in the team. */
  function choose(formId: string) {
    // What is on its way is what was on screen when they pressed Send.
    if (sent.busy) return false;
    // Someone already in the team trades places with whoever is held, as pressing their position does.
    const there = slots.indexOf(formId);
    if (held !== null && there >= 0 && there !== held) {
      press(there as Position);
      return true;
    }
    const from = base();
    const { draft: after, result } = tap(
      from,
      formId,
      forms,
      held ?? undefined,
    );
    if (guest && request.acceptsGuests) void loadGuestCheck();
    if (result.kind === "full") {
      setSaid("Tap who to replace first");
      return false;
    }
    edit({ type: "replace", draft: after });
    setHeld(null);
    setSaid(
      result.kind === "removed"
        ? `${who(formId)} is out`
        : result.kind === "swapped"
          ? `${who(formId)} in for ${who(result.previous)}`
          : `${who(formId)} added`,
    );
    return result.kind !== "removed";
  }
  /** A first press holds a position, the same one lets go, and another one trades the two. */
  function press(position: Position) {
    if (sent.busy) return;
    if (
      held === null ||
      held === position ||
      (!slots[held] && !slots[position])
    ) {
      // On a phone the characters are on the other screen, so an empty position leads to them.
      if (step === "send" && !slots[position] && !besideCharacters()) {
        turn("pick");
        sameTap.expect();
        pick.current?.focus({ preventScroll: true });
      }
      // What was said before is over; letting go would announce it again.
      setSaid("");
      setHeld(held === position ? null : position);
      return;
    }
    edit({ type: "replace", draft: trade(draft, held, position) });
    setHeld(null);
    const [one, other] = [slots[held], slots[position]];
    setSaid(
      one && other
        ? `${who(one)} and ${who(other)} swapped`
        : `${who((one ?? other)!)} moved to ${place(one ? position : held)}`,
    );
  }
  function takeOut(event: MouseEvent<HTMLButtonElement>) {
    const formId = held !== null && draft.slots[held];
    if (!formId || sent.busy) return;
    // The button goes away with who it was about, so the keyboard goes on from the place they leave.
    const team = event.currentTarget.closest("[data-team]");
    const seat = `[data-seat="${held}"]`;
    flushSync(() => {
      choose(formId);
    });
    // On the phone's bar Next comes back in its place.
    sameTap.expect();
    team?.querySelector<HTMLElement>(seat)?.focus({ preventScroll: true });
  }

  if (started && renderBuilder) {
    const builder = renderBuilder({
      account: started.account,
      token,
      request,
      constraints,
      draft,
      exit: () => {
        setStarted(null);
        picks.reload();
        setSaid("");
        setHeld(null);
      },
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
    picks.spend();
    if (renderBuilder) setStarted({ account, request: request.id });
    else setNotReady(account);
  }

  const way: Way =
    account !== null
      ? {
          kind: "account",
          name: session.state === "signed-in" ? session.account.name : "",
        }
      : request.acceptsGuests
        ? { kind: "guest", ready: guest }
        : { kind: "sign-in", ready: session.state !== "loading" };
  const missing = only ? affectedSelections(draft, index) : [];
  // Allowed when others are welcome, and still worth knowing before it is sent.
  const outside =
    only || index.ids.length === 0
      ? []
      : slots.filter(
          (formId): formId is string =>
            formId !== null &&
            !index.forms.has(formId) &&
            !index.teamOnly.includes(formId),
        );
  const faces = (theirTeam ?? []).map((formId) =>
    formView(formId, forms, catalog),
  );

  return (
    <Page state="open" action>
      <div className="mx-auto flex w-full max-w-[1240px] flex-1 flex-col px-3.5 pt-4 md:px-6 md:pt-6 lg:flex-row lg:items-start lg:gap-7 lg:pb-6">
        <main
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-5 max-lg:pb-5 lg:gap-6",
            (step === "send" || settled) && "max-lg:hidden",
          )}
        >
          {returning && (
            <InlineNotice
              tone="info"
              title="Welcome back"
              onDismiss={() => setWelcomeDismissed(true)}
            >
              You’re signed in and nothing has been sent.{" "}
              {filled > 0
                ? "Your team is still here: choose Next when it’s ready."
                : "Pick their team, then choose Next."}
            </InlineNotice>
          )}
          {account !== null && sent.used && (
            <InlineNotice tone="info">
              If you sent a team from this browser without an account, sign out
              to change it or take it back.
            </InlineNotice>
          )}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:gap-8">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="font-sans text-[14px] font-semibold text-gold-ink">
                A player needs help with
              </p>
              <h1
                ref={heading}
                tabIndex={-1}
                className="font-serif text-[29px] leading-[1.1] [overflow-wrap:anywhere] [text-wrap:balance] focus:outline-none md:text-[40px] md:leading-[1.08]"
              >
                {request.title}
              </h1>
              <Challenge
                description={request.description}
                constraints={constraints}
                videos={request.videos.length}
              />
            </div>
            {faces.length > 0 && request.snapshot.team && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 lg:w-[340px] lg:shrink-0">
                <div className="min-w-0 flex-[1_1_12rem]">
                  <div className="flex items-center gap-3">
                    <p className="font-sans text-[13px] text-text-3">
                      Their team now
                    </p>
                    <Button
                      variant="tertiary"
                      onClick={() => show("team")}
                      className={cn(jumpClass, "-my-2 text-[13px]")}
                    >
                      See their gear
                    </Button>
                  </div>
                  <div aria-hidden="true" className="flex gap-1">
                    {faces.map((face, i) => (
                      <PortraitArt
                        key={i}
                        name={face.name}
                        element={face.element}
                        src={face.portrait}
                        initialSize={14}
                        glyphSize={0}
                        frameOpacity={0}
                        className="aspect-square w-[30px] rounded-sm"
                      />
                    ))}
                  </div>
                </div>
                {/* Offered only while nobody is picked, as in the full builder: it would replace the team. It keeps its
                    place, so the characters below stay under the finger. */}
                <Button
                  className={filled > 0 ? "invisible" : undefined}
                  onClick={() => {
                    setHeld(null);
                    edit({
                      type: "replace",
                      draft: draftReducer(draft, {
                        type: "start",
                        team: request.snapshot.team!,
                      }),
                    });
                    setSaid("This is their team. Change whoever you like.");
                    pick.current?.focus({ preventScroll: true });
                  }}
                >
                  Start from it
                </Button>
              </div>
            )}
          </div>
          <section
            aria-labelledby="pick"
            className="flex min-w-0 flex-col gap-2.5"
          >
            <div>
              <h2
                id="pick"
                ref={pick}
                tabIndex={-1}
                className="font-serif text-[21px] font-semibold leading-[1.2] [text-wrap:balance] focus:outline-none md:text-[24px]"
              >
                Pick up to 6 to build them a team
              </h2>
              <p className="mt-0.5 font-sans text-[14px] text-text-2 md:text-[15px]">
                {index.ids.length === 0
                  ? "They haven’t shared any characters, so choose from the whole game."
                  : only
                    ? index.teamOnly.length > 0
                      ? `They own ${index.ids.length} of these. The rest are in their team.`
                      : index.ids.length === 1
                        ? "They own this character."
                        : `They own these ${index.ids.length} characters.`
                    : "Theirs come first. Others are fine."}
                {way.kind === "guest" && " No account needed."}
              </p>
            </div>
            {catalogFailed ? (
              <InlineNotice
                tone="warning"
                actions={<Button onClick={retryCatalog}>Try again</Button>}
              >
                The characters couldn’t be loaded.
              </InlineNotice>
            ) : !tiles ? (
              <SealedRegion message="Loading characters…" />
            ) : (
              <CharacterPicker
                theirs={tiles.theirs}
                others={tiles.others}
                only={only}
                legend={
                  index.ids.length > 0 && (
                    <MosaicKey
                      disclosure={{
                        ...request.snapshot.disclosure,
                        points: false,
                      }}
                    />
                  )
                }
                slots={slots}
                onPick={(tile: CollectionTile) => choose(tile.formId)}
                sameTap={sameTap}
              />
            )}
            {index.ids.length > 0 && (
              <MosaicKey
                disclosure={{ ...request.snapshot.disclosure, stellar: false }}
              />
            )}
          </section>
          {request.snapshot.team && (catalog || catalogFailed) && (
            <Section id="team" title="The team they use now">
              <CurrentTeam
                team={request.snapshot.team}
                catalog={catalog ?? null}
              />
            </Section>
          )}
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
          <p className="font-sans text-[13px] text-text-3">
            {statusLine("open", request.expiresAt)}
          </p>
          <PolicyFooter className="-mx-1.5" />
        </main>
        <TeamPanel
          headingRef={panel}
          hidden={step === "pick" && !settled}
          way={way}
          signInAvailable={signInAvailable}
          sent={sent}
          settled={settled}
          slots={slots}
          views={views}
          status={status}
          note={draft.explanation}
          missing={missing.map(
            ({ formId }) => formView(formId, forms, catalog).name,
          )}
          outside={outside.map(who)}
          gear={
            <GearSection
              slots={slots}
              views={views}
              forms={forms}
              gear={draft.gear}
              index={index}
              disabled={sent.busy}
              problem={guestGearProblem}
              onChange={(formId, build) =>
                void edit({ type: "gear", formId, build })
              }
            />
          }
          carrying={
            settled && sent.team
              ? Object.keys(gearOf(slots, sent.team.gear)).map(who)
              : []
          }
          onNote={(value) => {
            if (!sent.busy) edit({ type: "text", field: "explanation", value });
          }}
          held={held}
          onPress={press}
          onTakeOut={takeOut}
          onBack={() => turn("pick")}
          onSend={async () => {
            setHeld(null);
            const linked = linkedGear(slots, draft.gear).map(who);
            if (linked.length > 0)
              return {
                ok: false,
                code: "invalid-input",
                message: `Guests can’t send links. There is one in the gear of ${linked.join(", ")}: take it off or write its name.`,
              };
            const outcome = await sent.send(draft);
            if (outcome?.ok) {
              picks.spend();
              setSaid("");
              flushSync(() => {
                setChanging(false);
                setStep("pick");
              });
              if (step === "send") window.scrollTo(0, 0);
              panel.current?.focus({ preventScroll: true });
            } else if (outcome?.code === "snapshot-stale") reread();
            // A team they had already sent turned up: these picks are now a change to it.
            else if (outcome?.code === "already-sent") setChanging(true);
            return outcome;
          }}
          onChange={() => {
            base();
            turn("send");
          }}
          onKeep={() => {
            picks.spend();
            flushSync(() => {
              setHeld(null);
              setChanging(false);
              setStep("pick");
            });
            panel.current?.focus({ preventScroll: true });
          }}
          onTakeBack={async () => {
            const team = sent.team;
            const outcome = await sent.takeBack();
            if (outcome?.ok && team) {
              // The characters stay picked, so taking a team back by mistake costs one press.
              picks.edit({
                type: "replace",
                draft: {
                  ...draft,
                  slots: team.slots,
                  explanation: team.note,
                  gear: team.gear,
                },
              });
              flushSync(() => {
                setChanging(false);
                setSaid("Your team was taken back.");
              });
              (besideCharacters() ? panel : pick).current?.focus({
                preventScroll: true,
              });
            }
            return outcome;
          }}
          onNext={begin}
          onSignIn={signIn}
        >
          {sent.failed && (
            <InlineNotice
              tone="warning"
              actions={<Button onClick={sent.retry}>Try again</Button>}
            >
              We couldn’t check the team you sent from here.
            </InlineNotice>
          )}
          {cannotRemember && account === null && (
            <InlineNotice
              tone="info"
              onDismiss={() => setCannotRemember(false)}
            >
              This browser won’t let EdenForge remember this page while you sign
              in. After signing in, open the link again.
            </InlineNotice>
          )}
          {notReady !== null && notReady === account && (
            <InlineNotice
              tone="info"
              title="Contributing isn’t available yet"
              onDismiss={() => setNotReady(null)}
            >
              The team builder for proposals is coming soon. Nothing was sent
              and nothing from your collection has been shared.
            </InlineNotice>
          )}
        </TeamPanel>
      </div>
      {step === "pick" && !settled && (
        <div
          data-team
          className="sticky bottom-0 z-[4] flex flex-col gap-2 border-t border-border bg-plate px-3.5 pb-[calc(10px+var(--ef-safe-bottom))] pt-2 backdrop-blur-md md:flex-row md:items-end md:gap-4 md:px-6 lg:hidden"
        >
          <TeamStrip slots={slots} views={views} held={held} onPress={press} />
          <div className="flex items-center gap-3 md:min-w-0 md:flex-1">
            <p
              role="status"
              className="min-w-0 flex-1 font-sans text-[14px] leading-[1.35] text-text-2 [overflow-wrap:anywhere]"
            >
              {status}
            </p>
            {held !== null && slots[held] ? (
              <Button onClick={takeOut} className="h-12 shrink-0">
                Take out
              </Button>
            ) : (
              <Button
                ref={next}
                variant="primary"
                disabled={
                  (filled === 0 && account === null && !sent.team) ||
                  sent.checking
                }
                onClick={(event) => {
                  if (sameTap.is(event)) return;
                  if (way.kind === "account") begin();
                  else turn("send");
                }}
                className="h-12 shrink-0"
              >
                Next
              </Button>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}
