"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { reducedMotion, transition } from "../lib/fx";
import { useTheme } from "next-themes";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import {
  CollectionEntry,
  type CloudSaveState,
  type Screen,
} from "../features/collection/entry";
import type { CatalogReference } from "../features/catalog/query";
import { useShareFragment } from "../features/collection/hash";
import { AccountTrigger, useAccountSession } from "../features/account/account";
import { useStrategyUnread } from "../features/strategy-requests/client";
import { TeamCatalogReference } from "../features/preview/team-route";
import { cn } from "../lib/cn";
import { PolicyFooter } from "../features/policy/report";
import { JumpLink } from "./jump-link";
import { Symbol } from "./brand/brand";
import { NavIcon, PathIcon } from "./icons";
import { paths } from "./icon-paths";

const subscribe = () => () => {};
const useMounted = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

/** Navigation keys: the Collection-side screens plus the routed features. */
type NavKey = Screen | "requests";

const skipLabel: Record<NavKey, string> = {
  collection: "Skip to collection",
  shared: "Skip to shared view",
  team: "Skip to Team Builder",
  build: "Skip to Character Build preview",
  requests: "Skip to Requests",
};

/**
 * Unread proposals from the P3 overview. On the bar it floats over the icon and
 * on the sidebar it sits at the end of the row, so appearing never reflows the
 * item or moves anything around it.
 */
function UnreadBadge({
  count,
  floating = false,
}: {
  count: number;
  floating?: boolean;
}) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "pointer-events-none flex items-center justify-center rounded-full bg-border-deco px-1 font-sans text-[10.5px] font-semibold text-on-primary",
        floating
          ? "absolute -right-2.5 -top-1 h-[17px] min-w-[17px]"
          : "h-[18px] min-w-[18px]",
      )}
    >
      <span aria-hidden="true">{count > 99 ? "99+" : count}</span>
      <span className="sr-only">
        {count} unread {count === 1 ? "proposal" : "proposals"}
      </span>
    </span>
  );
}

const items: {
  key: NavKey;
  label: string;
  short: string;
  icon: keyof typeof paths;
  preview: boolean;
  /** A routed destination. Items without one switch the Collection-side screen. */
  href?: string;
  screen?: Screen;
}[] = [
  {
    key: "collection",
    label: "My Collection",
    short: "Collection",
    icon: "book",
    preview: false,
    href: "/",
    screen: "collection",
  },
  {
    key: "shared",
    label: "Shared view",
    short: "Shared",
    icon: "eye",
    preview: false,
    screen: "shared",
  },
  {
    key: "team",
    label: "Team Builder",
    short: "Team",
    icon: "users",
    preview: false,
    href: "/teams",
  },
  {
    key: "requests",
    label: "Requests",
    short: "Requests",
    icon: "requests",
    preview: false,
    href: "/requests",
  },
  {
    key: "build",
    label: "Character Build",
    short: "Build",
    icon: "shield",
    preview: true,
    screen: "build",
  },
];

/**
 * The approved Traveller's Codex shell: a 232px sidebar from 1024px, a 56px app bar plus bottom navigation
 * below it, and a single scrolling main area. Team Builder and Character Build are labelled visual previews.
 */
/** The gold marker that slides to the active destination (shared layout animation). */
function NavBar({ id, className }: { id: string; className: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.span
      layoutId={id}
      aria-hidden="true"
      className={cn("bg-border-deco", className)}
      transition={
        reduced
          ? { duration: 0 }
          : { type: "spring", stiffness: 420, damping: 34 }
      }
    />
  );
}

export function AppShell({
  reference,
  hostedOnly = false,
  requests = false,
  children,
}: {
  reference: CatalogReference;
  hostedOnly?: boolean;
  /** The Strategy Requests gate. Disabled, the item and its route are absent. */
  requests?: boolean;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const onTeamsRoute = pathname === "/teams";
  const onRequestsRoute = requests && pathname.startsWith("/requests");
  /** Every routed feature hides the Collection screens the same way. */
  const onFeatureRoute = onTeamsRoute || onRequestsRoute;
  // Character Build is an unfinished prototype with sample data: development only.
  const visible = items.filter(
    (item) =>
      (item.key !== "requests" || requests) &&
      (item.key !== "build" || process.env.NODE_ENV === "development"),
  );
  const columns = { 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5" }[
    visible.length
  ];
  const [visitedCollection, setVisitedCollection] = useState(!onFeatureRoute);
  if (!onFeatureRoute && !visitedCollection) setVisitedCollection(true);
  const [screen, setScreen] = useState<Screen>("collection");
  // Entering Team Builder resets the Collection-side screen. Done as the route actually changes, never on
  // click, so the previous screen is not swapped for Collection while the destination is still loading.
  const [seenPath, setSeenPath] = useState(onFeatureRoute);
  if (seenPath !== onFeatureRoute) {
    setSeenPath(onFeatureRoute);
    if (onFeatureRoute) setScreen("collection");
  }
  const [saveIssue, setSaveIssue] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<{
    account: string;
    label: string | null;
    saveState: CloudSaveState;
  } | null>(null);
  const reportCloudStatus = useCallback(
    (account: string, label: string | null, saveState: CloudSaveState) =>
      setCloudStatus({ account, label, saveState }),
    [],
  );
  const { session } = useAccountSession();
  const unread = useStrategyUnread(
    session.state === "signed-in" ? session.account.id : null,
    requests && !hostedOnly,
  );
  const currentCloudStatus =
    session.state === "signed-in" && cloudStatus?.account === session.account.id
      ? cloudStatus
      : null;
  const collectionSaveState = currentCloudStatus?.saveState;
  const teamsCollectionMessage =
    collectionSaveState === "pending"
      ? "Saving collection changes…"
      : collectionSaveState === "uncertain"
        ? "Collection save outcome unknown. Refresh Cloud in Collection to reconcile it."
        : collectionSaveState === "failed"
          ? "Collection changes could not be saved. Open Collection for details."
          : session.state === "guest" && saveIssue
            ? "Collection changes are not saved on this device. Open Collection to export a backup."
            : null;
  const storageLabel =
    session.state === "signed-in"
      ? (currentCloudStatus?.label ??
        (session.cloud
          ? "Loading cloud collection"
          : "Cloud collection unavailable"))
      : session.state === "expired"
        ? "Session expired"
        : session.state === "loading"
          ? "Checking your account…"
          : session.state === "offline"
            ? "Offline"
            : session.state === "unavailable"
              ? "Account service unavailable"
              : saveIssue
                ? "Not saved. Export a backup."
                : "Saved on this device";
  const saved =
    storageLabel === "Saved on this device" ||
    storageLabel === "Saved to cloud";
  const fragment = useShareFragment();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const mounted = useMounted();
  const current: NavKey =
    fragment || hostedOnly
      ? "shared"
      : onRequestsRoute
        ? "requests"
        : onTeamsRoute
          ? "team"
          : screen;
  const go = (next: Screen) => {
    if (hostedOnly) {
      if (next !== "shared") router.push("/");
      return;
    }
    if (fragment) {
      window.history.pushState(null, "", "#roster");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
    setScreen(next);
    if (onFeatureRoute) router.push("/");
    // The scroll reset belongs to the screen change below. Only a repeat tap on the active screen resets it now.
    if (next === current)
      document
        .querySelector<HTMLElement>("[data-scroller]")
        ?.scrollTo({ top: 0 });
  };
  // One transition per destination change, started before the new screen is first painted so it never shows
  // at full opacity first. A newer change replaces a running one, so rapid navigation cannot queue animations.
  const firstScreen = useRef(true);
  const entrance = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (firstScreen.current) {
      firstScreen.current = false;
      return;
    }
    entrance.current?.cancel();
    entrance.current = null;
    const scroller = document.querySelector<HTMLElement>("[data-scroller]");
    scroller?.scrollTo({ top: 0 });
    if (reducedMotion() || !scroller) return;
    const animation = scroller.animate(
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
    entrance.current = animation;
    animation.onfinish = animation.oncancel = () => {
      if (entrance.current === animation) entrance.current = null;
    };
  }, [current]);
  const dark = mounted && resolvedTheme === "dark";
  const themeOptions = [
    { value: "light", label: "Light", path: paths.sun },
    { value: "dark", label: "Dark", path: paths.moon },
    { value: "system", label: "System", path: paths.monitor },
  ];
  const activeTheme = (mounted ? theme : "system") ?? "system";

  const navButton = (
    item: (typeof items)[number],
    className: string,
    children: React.ReactNode,
  ) =>
    item.href ? (
      <Link
        key={item.key}
        href={item.href}
        aria-current={current === item.key ? "page" : undefined}
        onNavigate={(event) => {
          // Collection is a route, but from a Collection screen it only swaps
          // the screen. Team Builder and Requests always navigate.
          if (item.screen && !onFeatureRoute && !hostedOnly) {
            event.preventDefault();
            go(item.screen);
          }
        }}
        className={className}
      >
        {children}
      </Link>
    ) : (
      <button
        key={item.key}
        type="button"
        aria-current={current === item.key ? "page" : undefined}
        onClick={() => {
          if (item.screen) go(item.screen);
        }}
        className={className}
      >
        {children}
      </button>
    );

  return (
    <>
      <JumpLink
        target="roster"
        className="fixed left-2 top-2 z-[80] -translate-y-[150%] rounded-md bg-raised px-4 py-3 font-sans font-semibold text-text shadow-ef-2 focus:translate-y-0"
      >
        {skipLabel[current]}
      </JumpLink>
      <div className="relative flex h-dvh overflow-hidden ef-canvas text-text">
        <aside
          aria-label="Primary"
          className="hidden w-[232px] flex-none flex-col gap-7 overflow-y-auto border-r border-border bg-sunken px-3.5 pb-[18px] pt-[22px] lg:flex"
        >
          <div className="flex items-center gap-2.5 px-2">
            <Symbol size={30} gold />
            <div className="flex flex-col gap-0.5">
              <span className="font-serif text-[21px] font-normal leading-none tracking-[0.01em]">
                EdenForge
              </span>
              <span className="font-serif text-[13px] tracking-[0.02em] text-text-3">
                The traveller’s codex
              </span>
            </div>
          </div>
          <nav aria-label="Main" className="flex flex-col gap-0.5">
            {visible
              .filter((i) => !i.preview)
              .map((item) =>
                navButton(
                  item,
                  cn(
                    "relative flex h-11 items-center gap-3 rounded-md px-3 text-left font-sans text-[15px] transition-colors duration-fast ease-standard hover:bg-secondary",
                    current === item.key
                      ? "bg-selected font-semibold text-text"
                      : "font-medium text-text-2",
                  ),
                  <>
                    {current === item.key && (
                      <NavBar
                        id="nav-side"
                        className="absolute -left-3.5 bottom-2.5 top-2.5 w-[3px] rounded-r-[3px]"
                      />
                    )}
                    <NavIcon
                      name={item.icon}
                      className={
                        current === item.key ? "text-gold-ink" : "text-text-3"
                      }
                    />
                    <span className="flex-1">{item.label}</span>
                    {item.key === "requests" && <UnreadBadge count={unread} />}
                  </>,
                ),
              )}
            {visible.some((i) => i.preview) && (
              <span className="mx-3 mb-1.5 mt-[18px] font-sans text-[11.5px] font-semibold uppercase tracking-[0.14em] text-text-3">
                Future reference
              </span>
            )}
            {visible
              .filter((i) => i.preview)
              .map((item) =>
                navButton(
                  item,
                  cn(
                    "relative flex h-11 items-center gap-3 rounded-md px-3 text-left font-sans text-[15px] transition-colors duration-fast hover:bg-secondary",
                    current === item.key
                      ? "bg-selected font-semibold text-text"
                      : "font-medium text-text-2",
                  ),
                  <>
                    {current === item.key && (
                      <NavBar
                        id="nav-side"
                        className="absolute -left-3.5 bottom-2.5 top-2.5 w-[3px] rounded-r-[3px]"
                      />
                    )}
                    <NavIcon
                      name={item.icon}
                      className={
                        current === item.key ? "text-gold-ink" : "text-text-3"
                      }
                    />
                    <span className="flex-1">{item.label}</span>
                    <span className="rounded-[3px] border border-border-control px-1.5 py-[3px] text-[11px] font-semibold tracking-[0.04em] text-text-3">
                      PREVIEW
                    </span>
                  </>,
                ),
              )}
          </nav>
          <div className="mt-auto flex flex-col gap-3">
            <AccountTrigger />
            <div
              role="radiogroup"
              aria-label="Theme"
              className="grid grid-cols-3 gap-0.5 rounded-md bg-secondary p-[3px]"
            >
              {themeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={activeTheme === option.value}
                  title={option.label}
                  onClick={() => void transition(() => setTheme(option.value))}
                  className={cn(
                    "flex h-12 flex-col items-center justify-center gap-[3px] rounded-sm font-sans text-[12px]",
                    activeTheme === option.value
                      ? "bg-surface font-semibold text-text shadow-[var(--ef-shadow-1),inset_0_0_0_1px_var(--ef-border)]"
                      : "font-medium text-text-2",
                  )}
                >
                  <PathIcon d={option.path} size={15} stroke={1.9} />
                  {option.label}
                </button>
              ))}
            </div>
            {!onTeamsRoute && (
              <span
                role="status"
                className={cn(
                  "flex items-center gap-2 px-1.5 font-sans text-[12.5px]",
                  saveIssue ? "text-warning" : "text-text-3",
                )}
              >
                {!saved ? (
                  <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <CheckCircle2
                    size={14}
                    strokeWidth={2}
                    aria-hidden="true"
                    className="text-owned-ink"
                  />
                )}
                {hostedOnly ? "Read-only snapshot" : storageLabel}
              </span>
            )}
            <PolicyFooter className="-mx-0.5 -mt-1" />
          </div>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-[calc(56px+var(--ef-safe-top))] flex-none items-center gap-2.5 border-b border-border bg-sunken pb-0 pl-4 pr-1 pt-[var(--ef-safe-top)] lg:hidden">
            <Symbol size={26} gold />
            <span className="flex-1 font-serif text-[20px] font-normal tracking-[0.01em]">
              EdenForge
            </span>
            <AccountTrigger compact />
            <button
              type="button"
              aria-label={
                dark ? "Switch to light theme" : "Switch to dark theme"
              }
              onClick={() =>
                void transition(() => setTheme(dark ? "light" : "dark"))
              }
              className="grid size-11 place-items-center rounded-md text-text-2 hover:bg-secondary"
            >
              <PathIcon d={dark ? paths.sun : paths.moon} size={19} />
            </button>
          </header>

          {!onFeatureRoute &&
            (session.state === "signed-in" || session.state === "expired") && (
              <p
                role="status"
                className="flex-none border-b border-border bg-sunken px-4 py-1.5 font-sans text-xs text-text-2 lg:hidden"
              >
                {storageLabel}
              </p>
            )}

          {onFeatureRoute && teamsCollectionMessage && (
            <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-sunken px-4 py-2 text-sm text-text-2 md:px-6">
              <p role="status">{teamsCollectionMessage}</p>
              {collectionSaveState !== "pending" && (
                <Link
                  href="/"
                  className="font-semibold text-text underline underline-offset-2"
                >
                  Open Collection
                </Link>
              )}
            </div>
          )}

          <main
            id="roster"
            data-scroller
            tabIndex={-1}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden outline-none"
          >
            {(!onFeatureRoute || visitedCollection || fragment) && (
              <div hidden={onFeatureRoute && !fragment}>
                <CollectionEntry
                  reference={reference}
                  screen={current === "requests" ? "collection" : current}
                  onScreen={go}
                  onSaveIssue={setSaveIssue}
                  onCloudStatus={reportCloudStatus}
                  hostedOnly={hostedOnly}
                />
              </div>
            )}
            {onFeatureRoute && !fragment && (
              <TeamCatalogReference.Provider value={reference}>
                {children}
              </TeamCatalogReference.Provider>
            )}
            <PolicyFooter className="justify-center px-4 pb-5 pt-2 lg:hidden" />
          </main>

          <nav
            aria-label="Primary"
            className={cn(
              "grid flex-none border-t border-border bg-sunken px-1 pb-[calc(4px+var(--ef-safe-bottom))] pt-1 lg:hidden",
              columns,
            )}
          >
            {visible.map((item) =>
              navButton(
                item,
                cn(
                  "relative flex h-14 flex-col items-center justify-center gap-1 px-0.5 font-sans",
                  visible.length > 4 ? "text-[11px]" : "text-[12px]",
                  current === item.key
                    ? "font-semibold text-text"
                    : "font-medium text-text-2",
                ),
                <>
                  {current === item.key && (
                    <NavBar
                      id="nav-bottom"
                      className="absolute -top-1 left-[28%] right-[28%] h-0.5 rounded-[2px]"
                    />
                  )}
                  <span className="relative">
                    <NavIcon
                      name={item.icon}
                      size={20}
                      className={
                        current === item.key ? "text-gold-ink" : "text-text-3"
                      }
                    />
                    {item.key === "requests" && (
                      <UnreadBadge count={unread} floating />
                    )}
                  </span>
                  <span className="max-w-full truncate">{item.short}</span>
                </>,
              ),
            )}
          </nav>
        </div>
      </div>
    </>
  );
}
