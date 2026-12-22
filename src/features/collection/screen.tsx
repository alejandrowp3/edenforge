"use client";

import Link from "next/link";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  startTransition,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
} from "react";
import { flushSync } from "react-dom";
import { useReducedMotion } from "motion/react";
import { Lock, RefreshCw, Search, Share2 } from "lucide-react";
import {
  Button,
  PrimaryFrame,
  buttonClass,
  primaryClass,
} from "../../components/ui/button";
import { Dialog } from "../../components/dialog";
import { SearchField, SegmentedControl } from "../../components/ui/fields";
import {
  InlineNotice,
  ToastRegion,
  type ToastMessage,
} from "../../components/ui/feedback";
import { EditorialIndex } from "./editorial-index";
import { MoreRecords } from "./more-records";
import {
  lastAtOrAbove,
  letterStore,
  onScreenBelow,
  type LetterStore,
} from "./letter-tracking";
import { CharacterRecord } from "../../components/codex/record";
import {
  PortraitTile,
  labelFor,
  type FormActions,
} from "../../components/codex/forms";
import {
  AlphabetRail,
  CompletionSummary,
  LetterSheet,
  ViewSwitcher,
  letterId,
} from "../../components/codex/navigation";

import { PathIcon, StarGlyph } from "../../components/icons";
import { paths } from "../../components/icon-paths";
import { cn } from "../../lib/cn";
import { useIsLarge, useIsMedium } from "../../lib/hooks";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import { renditionSource, type ArtworkVariant } from "../catalog/portrait";
import {
  groupIdentities,
  byLowestCompletion,
  isAlter,
  identityLookup,
  sectionByLetter,
} from "./identities";
import {
  ActiveFilters,
  FilterPanelBody,
  activeChips,
  emptyFilters,
  matchesForm,
  type Filters,
} from "./filters";
import {
  Credits,
  ImportExportDialog,
  ReplaceDialog,
  ShareDialog,
} from "./dialogs";
import {
  emptyCollection,
  exportCollection,
  maxCollectionBytes,
  pointsFor,
  progressFor,
  readCollection,
  type Change,
  type Collection,
} from "./model";
import { usePreferences } from "./preferences";
import { CollectionLoading } from "./loading";
import {
  CollectionHeading,
  collectionFrame,
  collectionRosterRow,
  collectionSection,
  recordGrid,
  type CollectionVariant,
} from "./layout";
import { awakeningStats } from "./stats";
import { catalogStatus, reviewedOn } from "../catalog/status";
import { ElementMedals } from "./medals";
import { CharacterDetail } from "./detail";
import { GridFlip } from "./grid-motion";
import { flyClose, flyOpen, landFlight } from "../../lib/fx";
import { snapshotOf, type ShareMeta } from "./share";
import { count } from "../../lib/plural";
import type { Replacement } from "./store";
import {
  HostedShareDialog,
  type HostedShareProps,
} from "./hosted-share-dialog";
import type { DetailEdit } from "./edits";
import type { SharePrivacy } from "./hosted-share";
import type { EditorCloud } from "./progression";

// Guest commits locally. Cloud also exposes the outcome of its optimistic change.
type AcceptedChange = Change & { completion?: Promise<boolean> };
type UndoResult = "undone" | "conflict" | "unavailable";
type Props = {
  /** mine: editable. preview: read-only view of your own snapshot. shared: someone else's snapshot from a link. */
  variant: CollectionVariant;
  catalog: Catalog;
  collection: Collection;
  confirmedCollection?: Collection;
  editorCloud?: EditorCloud;
  issue?: string | null;
  recoveryRequired?: boolean;
  toggle?: (id: string) => AcceptedChange | null;
  awaken?: (id: string, awakened: boolean) => AcceptedChange | null;
  markOwned?: (ids: string[]) => AcceptedChange | null;
  update?: (edit: DetailEdit) => AcceptedChange | null;
  undo?: (change: Change) => UndoResult | Promise<UndoResult>;
  replace?: (
    collection: Collection,
    revision?: number,
  ) => Replacement | Promise<Replacement>;
  confirmedRevision?: number;
  replacementBlocked?: boolean;
  includeAwakenings?: boolean;
  onIncludeAwakenings?: (value: boolean) => void;
  onPreviewShared?: () => void;
  onOpenMine?: () => void;
  hostedShare?: HostedShareProps;
  sharedReturnHref?: string;
  sharedPrivacy?: SharePrivacy;
  /** Who shared the link and when (guest links only, both optional). */
  sharedMeta?: ShareMeta;
  onRefreshCloud?: () => void;
  refreshDisabled?: boolean;
};

/** Keys that scroll the page: pressed during a jump, they take over from it. */
const navigationKeys = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);
const takeOverEvents = [
  "wheel",
  "touchstart",
  "keydown",
  "pointerdown",
] as const;

/** The banner sentence of a shared link: the date it was made when the link carries one. */
function sharedNote(meta?: ShareMeta) {
  const base = "Nothing here changes your own collection.";
  if (!meta?.date) return base;
  const when = new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(meta.date + "T00:00:00Z"));
  return `Shared on ${when}. ${base}`;
}

const toolbarHeight = () =>
  document.querySelector<HTMLElement>('[data-scroller] [role="search"]')
    ?.offsetHeight ?? 68;

const useLetter = (store: LetterStore) =>
  useSyncExternalStore(store.subscribe, store.get, store.get);

function TrackedRail({
  store,
  ...props
}: { store: LetterStore } & Omit<
  React.ComponentProps<typeof AlphabetRail>,
  "current"
>) {
  return <AlphabetRail current={useLetter(store)} {...props} />;
}
function TrackedLetterSheet({
  store,
  ...props
}: { store: LetterStore } & Omit<
  React.ComponentProps<typeof LetterSheet>,
  "current"
>) {
  return <LetterSheet current={useLetter(store)} {...props} />;
}

/** The section under the toolbar line (a binary search over the sections' tops). */
function sectionAt(main: HTMLElement, line: number) {
  const sections = main.querySelectorAll<HTMLElement>("[data-sec]");
  const top = main.getBoundingClientRect().top;
  const found = lastAtOrAbove(
    sections.length,
    (index) => sections[index].getBoundingClientRect().top - top,
    line,
  );
  return found < 0 ? null : (sections[found].dataset.sec ?? null);
}

/** The first row of the gallery is fetched at once (six tiles: one desktop row, three mobile rows) and the very first
 *  portrait, the likely Largest Contentful Paint, at high priority. Every other portrait stays lazy. */
const EAGER_TILES = 6;
function tileLoad(
  sections: readonly { items: readonly unknown[] }[],
  section: number,
  index: number,
): "lead" | "eager" | "lazy" {
  let position = index;
  for (let s = 0; s < section && position < EAGER_TILES; s += 1)
    position += sections[s].items.length;
  if (position === 0) return "lead";
  return position < EAGER_TILES ? "eager" : "lazy";
}

/** Codex records drawn at first, and added each time the end of the list comes near. */
const FIRST_RECORDS = 12;
const MORE_RECORDS = 24;

function firstRecords<S extends { items: readonly unknown[] }>(
  sections: readonly S[],
  limit: number,
): S[] {
  const kept: S[] = [];
  for (const section of sections) {
    if (limit <= 0) break;
    kept.push({ ...section, items: section.items.slice(0, limit) });
    limit -= section.items.length;
  }
  return kept;
}

export function CollectionScreen({
  variant,
  catalog,
  collection,
  confirmedCollection,
  editorCloud,
  issue,
  recoveryRequired = false,
  toggle,
  awaken,
  markOwned,
  update,
  undo,
  replace,
  confirmedRevision,
  replacementBlocked = false,
  includeAwakenings = true,
  onIncludeAwakenings,
  onPreviewShared,
  onOpenMine,
  hostedShare,
  sharedReturnHref = "#roster",
  sharedPrivacy,
  sharedMeta,
  onRefreshCloud,
  refreshDisabled,
}: Props) {
  const readOnly = variant !== "mine";
  // Legacy fragments have no privacy metadata. Read individual values as
  // supplied, without claiming that a missing field is a negative or a total.
  const visibleProgress = (id: string) =>
    readOnly && sharedPrivacy?.stellar === false
      ? { owned: progressFor(collection, id)?.owned ?? false }
      : progressFor(collection, id);
  const showAwakening = variant === "mine" || sharedPrivacy?.stellar === true;
  const reduced = useReducedMotion() ?? false;
  const large = useIsLarge();
  const medium = useIsMedium();
  const { view, density, setView, setDensity, ready } = usePreferences();
  const effectiveDensity =
    density === "comfortable" ? "comfortable" : "compact";

  const [filters, setFilters] = useState<Filters>(() => emptyFilters(readOnly));
  const [sheet, setSheet] = useState<
    "progress" | "filters" | "letters" | "io" | "share" | null
  >(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string>();
  const [details, setDetails] = useState<Form | null>(null);
  // Where the detail was opened from, and the forms that were shown then: previous/next stay inside that list.
  const [trail, setTrail] = useState<{
    origin: string;
    opener: HTMLButtonElement;
    ids: string[];
  } | null>(null);
  const shownRef = useRef<Form[]>([]);
  const [replacement, setReplacement] = useState<{
    collection: Collection | "empty";
    file: string;
    reviewed?: { revision: number; collection: Collection };
  } | null>(null);
  const [replacing, setReplacing] = useState(false);
  const backup = confirmedCollection ?? collection;
  const shareSnapshot = useMemo(
    () => snapshotOf(backup, includeAwakenings, identityLookup(catalog.forms)),
    [backup, includeAwakenings, catalog.forms],
  );
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading] = useState(() => letterStore("A"));
  const [stuck, setStuck] = useState(false);
  /** A jump in progress: the tracker shows its letter until the scroll ends or the reader takes over. */
  const flight = useRef<{
    letter: string;
    release: () => void;
    cancel: () => void;
  } | null>(null);
  /** The letter the reader last chose; kept at the end of the list while its section is on screen. */
  const pinned = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const toastId = useRef(0);
  const anchor = useRef<string | null>(null);

  const { forms } = catalog;
  const deferredSearch = useDeferredValue(filters.search);
  const searchStale = deferredSearch !== filters.search;
  const term = deferredSearch.trim().toLocaleLowerCase("en");
  const identities = useMemo(() => groupIdentities(forms), [forms]);
  // The counterpart is only a navigation shortcut. Progress never uses the display name.
  const counterparts = details
    ? identities.filter(
        (identity) =>
          identity.name === details.name && identity.alter !== isAlter(details),
      )
    : [];
  const catalogIndex = useMemo(
    () => new Map(forms.map((form, index) => [form.id, index])),
    [forms],
  );
  const formById = useMemo(
    () => new Map(forms.map((form) => [form.id, form])),
    [forms],
  );
  const formIds = useMemo(() => new Set(forms.map((form) => form.id)), [forms]);
  const presentElements = useMemo(
    () => new Set(forms.flatMap((form) => form.elements as string[])),
    [forms],
  );
  const presentWeapons = useMemo(
    () =>
      new Set(
        forms.flatMap((form) => (form.weapon ? [form.weapon as string] : [])),
      ),
    [forms],
  );
  const portraitFor = useCallback(
    (form: Form, variant: ArtworkVariant = "thumbnail") =>
      renditionSource(form, catalog, variant),
    [catalog],
  );

  const recordPortraitOf = useCallback(
    (form: Form) =>
      portraitFor(
        form,
        effectiveDensity === "comfortable" ? "card" : "thumbnail",
      ),
    [portraitFor, effectiveDensity],
  );

  const ownedId = useCallback(
    (id: string) => collection.forms[id]?.owned === true,
    [collection.forms],
  );

  // Statistics come from the real catalog and the player's recorded progression.
  const stats = useMemo(() => {
    const isOwned = (id: string) => collection.forms[id]?.owned === true;
    const owned = forms.filter((form) => isOwned(form.id)).length;
    const awakening = awakeningStats(forms, collection);
    const done = identities.filter((identity) =>
      identity.forms.every((form) => isOwned(form.id)),
    ).length;
    const stage = (
      key: string,
      label: string,
      full: string,
      pick: (form: Form) => boolean,
    ) => {
      const list = forms.filter(pick);
      return {
        key,
        label,
        full,
        total: list.length,
        owned: list.filter((form) => isOwned(form.id)).length,
      };
    };
    return {
      owned,
      awakening,
      done,
      stages: [
        stage("NS", "NS", styleLabels.NS, (form) => form.style === "NS"),
        stage("AS", "AS", styleLabels.AS, (form) => form.style === "AS"),
        stage("ES", "ES", styleLabels.ES, (form) => form.style === "ES"),
        stage("Alter", "Alter", "Alter forms", (form) =>
          form.style.startsWith("AC"),
        ),
      ],
    };
  }, [forms, identities, collection]);
  const percent =
    stats.owned === forms.length
      ? 100
      : Math.min(99, Math.round((stats.owned / forms.length) * 100));
  const unknownOwned = Object.keys(collection.forms).filter(
    (id) => !formIds.has(id) && progressFor(collection, id)?.owned,
  );

  const visible = useMemo(
    () =>
      forms.filter((form) => {
        const progress = collection.forms[form.id];
        return matchesForm(form, filters, term, {
          owned: progress?.owned === true,
          awakened: progress?.owned ? progress.stellar : undefined,
          shared: readOnly,
        });
      }),
    [forms, filters, term, collection.forms, readOnly],
  );
  const visibleByIdentity = useMemo(() => {
    const map = new Map<string, Form[]>();
    for (const form of visible)
      map.set(form.identityId, [...(map.get(form.identityId) ?? []), form]);
    return map;
  }, [visible]);
  const ordered = useMemo(() => {
    const list = identities.filter((identity) =>
      visibleByIdentity.has(identity.id),
    );
    if (filters.sort === "least")
      return byLowestCompletion(
        list,
        (id) => collection.forms[id]?.owned === true,
      );
    return list;
  }, [identities, visibleByIdentity, filters.sort, collection.forms]);
  const byName = filters.sort === "name";
  const sections = useMemo(
    () =>
      byName
        ? sectionByLetter(ordered, (identity) => identity.letter)
        : [{ letter: "", items: ordered }],
    [ordered, byName],
  );
  // Only the records near the reader are drawn: all of them at once held a phone's main thread for seconds.
  const [limit, setLimit] = useState(FIRST_RECORDS);
  const recordSections = useMemo(
    () => firstRecords(sections, limit),
    [sections, limit],
  );
  const moreRecords = limit < ordered.length;
  const sectionsRef = useRef(sections);
  useEffect(() => {
    sectionsRef.current = sections;
  }, [sections]);
  /** Draws through a letter's section before anything measures or scrolls to it. */
  const drawThrough = useCallback((letter: string) => {
    let through = 0;
    for (const section of sectionsRef.current) {
      through += section.items.length;
      if (section.letter === letter) {
        flushSync(() =>
          setLimit((now) => Math.max(now, through + MORE_RECORDS)),
        );
        return;
      }
    }
  }, []);
  const drawMore = useCallback(
    () => startTransition(() => setLimit((now) => now + MORE_RECORDS)),
    [],
  );
  const gridSections = useMemo(
    () =>
      sections.map((section) => ({
        letter: section.letter,
        meta: section.items,
        items: section.items.flatMap(
          (identity) => visibleByIdentity.get(identity.id) ?? [],
        ),
      })),
    [sections, visibleByIdentity],
  );
  // The grid glides only when what is shown, or its order, changes: the same number of results can be a different set.
  const flipKey = useMemo(
    () =>
      `${view}|${density}|` +
      gridSections
        .map((section) => section.items.map((form) => form.id).join(","))
        .join("/"),
    [view, density, gridSections],
  );
  const letters = useMemo(
    () => new Set(sections.map((section) => section.letter)),
    [sections],
  );
  const defaultStatus = readOnly ? "owned" : "all";
  const chips = activeChips(filters, readOnly);
  const activeCount = chips.length - (filters.status !== defaultStatus ? 1 : 0);
  const narrowed = chips.length > 0 || Boolean(filters.search);
  const patchFilters = (patch: Partial<Filters>) =>
    setFilters((existing) => ({ ...existing, ...patch }));
  const clearFilters = () =>
    setFilters((existing) => ({
      ...emptyFilters(readOnly),
      search: existing.search,
      sort: existing.sort,
    }));
  const missingShown = visible.filter(
    (form) => !collection.forms[form.id]?.owned,
  );
  const counts = {
    all: forms.length,
    owned: stats.owned,
    missing: forms.length - stats.owned,
  };

  const announce = useCallback(
    (message: string, change?: AcceptedChange | null) => {
      toastId.current += 1;
      const id = toastId.current;
      setToast({
        id,
        pending: Boolean(change?.completion),
        message: change?.completion ? "Saving changes to cloud…" : message,
        action:
          change && undo
            ? {
                label: "Undo",
                run: async () => {
                  const undoId = ++toastId.current;
                  if (confirmedCollection)
                    setToast({
                      id: undoId,
                      pending: true,
                      message: "Saving Undo to cloud…",
                    });
                  const result = await undo(change);
                  if (toastId.current !== undoId) return;
                  setToast(
                    result === "undone"
                      ? { id: ++toastId.current, message: "Change undone." }
                      : {
                          id: ++toastId.current,
                          tone: "error",
                          message:
                            result === "conflict"
                              ? "Could not undo because this record changed."
                              : "Undo could not be confirmed. Refresh the cloud collection before trying again.",
                        },
                  );
                },
              }
            : undefined,
      });
      void change?.completion?.then((saved) => {
        // A newer edit, undo or dismissal takes precedence over a late response.
        setToast((current) =>
          current?.id !== id
            ? current
            : saved
              ? { ...current, pending: false, message }
              : {
                  id,
                  tone: "error",
                  message:
                    "Cloud save not confirmed. Review your collection before trying again.",
                },
        );
      });
    },
    [undo, confirmedCollection],
  );
  useEffect(() => {
    if (!toast || toast.pending) return;
    const timer = window.setTimeout(
      () => setToast(null),
      toast.action ? 9000 : 5000,
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  const nameOf = useCallback(
    (id: string) => {
      const form = formById.get(id);
      return form ? labelFor(form) : id;
    },
    [formById],
  );
  const onToggle = useCallback(
    (id: string) => {
      const change = toggle?.(id);
      if (!change) return false;
      announce(
        change.forms[id]?.after?.owned
          ? `${nameOf(id)} recorded.`
          : `${nameOf(id)} removed. Rarity and awakening notes are kept.`,
        change,
      );
      return true;
    },
    [toggle, announce, nameOf],
  );
  const onAwaken = useCallback(
    (id: string, awakened: boolean) => {
      const change = awaken?.(id, awakened);
      if (!change) return false;
      announce(
        !awakened
          ? `Awakening cleared · ${nameOf(id)}`
          : change.forms[id]?.before?.owned
            ? `Stellar Awakening · ${nameOf(id)}`
            : `Recorded and awakened · ${nameOf(id)}`,
        change,
      );
      return true;
    },
    [awaken, announce, nameOf],
  );
  // The portrait glides between its tile and the detail stage. Only the tile involved carries the shared name.
  const tileArt = (id: string) =>
    document.querySelector<HTMLElement>(`[data-art="${CSS.escape(id)}"]`);
  const astrolabe = () => document.querySelector<HTMLElement>(".ef-astrolabe");
  const openDetails = useCallback((form: Form, opener: HTMLButtonElement) => {
    const shown = shownRef.current;
    const ids = shown.some((item) => item.id === form.id)
      ? shown.map((item) => item.id)
      : [form.id];
    // A local shared element (fx.ts), not a document View Transition: see flyOpen.
    void flyOpen(
      tileArt(form.id),
      () => {
        setTrail({ origin: form.id, opener, ids });
        setDetails(form);
      },
      () => {
        const surface = astrolabe();
        return {
          surface,
          sphere: surface?.querySelector<HTMLElement>(".sphere"),
        };
      },
    );
  }, []);
  // A flight still in the air when the screen goes away lands at once.
  useEffect(() => landFlight, []);
  const closeDetails = (form: Form) => {
    const surface = astrolabe();
    void flyClose(
      surface?.querySelector<HTMLElement>(".sphere"),
      surface,
      tileArt(form.id),
      () => {
        setDetails(null);
        setTrail(null);
      },
    ).then(() => {
      // Focus goes back to the control that opened the detail, wherever the player browsed meanwhile.
      const target = (id: string) =>
        document.querySelector<HTMLElement>(
          `[data-details-id="${CSS.escape(id)}"]`,
        );
      // Prefer the actual trigger. A filter or breakpoint can remove it.
      const opener = trail?.opener;
      const control =
        opener?.isConnected && opener.getClientRects().length
          ? opener
          : (target(trail?.origin ?? form.id) ?? target(form.id) ?? scroller());
      control?.focus({ preventScroll: true });
    });
  };
  const actions = useMemo<FormActions>(
    () => ({ readOnly, onToggle, onAwaken, onDetails: openDetails }),
    [readOnly, onToggle, onAwaken, openDetails],
  );
  // Previous and next follow the forms currently shown, in the order they are shown.
  const navList = useMemo(
    () =>
      ordered.flatMap((identity) => visibleByIdentity.get(identity.id) ?? []),
    [ordered, visibleByIdentity],
  );
  useEffect(() => {
    shownRef.current = navList;
  }, [navList]);
  const onExpand = useCallback(
    (id: string) =>
      setExpanded((set) => {
        const next = new Set(set);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  function download() {
    const url = URL.createObjectURL(
      new Blob([exportCollection(backup)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "edenforge-collection.json";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce("Backup downloaded.");
  }

  async function selectImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    try {
      if (file.size > maxCollectionBytes)
        throw new Error("This collection file is too large.");
      setReplacement({
        collection: readCollection(await file.text()),
        file: file.name,
        reviewed:
          confirmedRevision === undefined
            ? undefined
            : { revision: confirmedRevision, collection: backup },
      });
      setSheet(null);
    } catch (failure) {
      setSheet(null);
      setError(
        failure instanceof Error
          ? failure.message
          : "The file could not be imported.",
      );
    }
  }

  const scroller = () => document.querySelector<HTMLElement>("[data-scroller]");
  /**
   * Jumps to a letter. Near letters glide with native smooth scrolling. Far ones (more than two screens) first move
   * instantly to one screen before the section and glide the rest, so the sections in between are never rendered and
   * their portraits never requested. `direct` (scrubbing) and reduced motion move at once. A new jump replaces the
   * one in flight. When the glide ends the landing is measured again, because sections rendered on the way can
   * change size, and corrected without animation.
   */
  const jump = useCallback(
    (letter: string, mode: "glide" | "direct" = "glide") => {
      const main = scroller();
      if (!main) return;
      drawThrough(letter);
      // The destination is looked up again at every measure: search, filters, a view change or a resize can replace
      // or move the section during the jump. A section that is gone or hidden (another screen) gives no target, and
      // the jump then ends without moving the reader.
      const target = () => {
        const section = main.querySelector<HTMLElement>(
          `[data-sec="${letter}"]`,
        );
        if (!main.isConnected || !section || !section.getClientRects().length)
          return null;
        return Math.min(
          main.scrollHeight - main.clientHeight,
          Math.max(
            0,
            section.getBoundingClientRect().top -
              main.getBoundingClientRect().top +
              main.scrollTop -
              toolbarHeight(),
          ),
        );
      };
      const top = target();
      if (top === null) return;
      flight.current?.release();
      reading.set(letter);
      pinned.current = letter;
      document.getElementById(letterId(letter))?.focus({ preventScroll: true });
      const distance = top - main.scrollTop;
      if (reduced || mode === "direct" || Math.abs(distance) < 1) {
        main.scrollTo({ top, behavior: "instant" });
        return;
      }
      // The glide ends with `scrollend` (Baseline 2025); the landing is then measured again and any miss corrected
      // without animation. A far jump starts its glide in the next frame: the browser fires scroll events, including
      // the instant first leg's `scrollend`, before animation frame callbacks, so that event cannot end the glide.
      // Without `scrollend`, the landing waits until the position has stopped changing across two quiet checks.
      let frame = 0;
      let timer = 0;
      let seen = main.scrollTop;
      let still = false;
      const ended = "onscrollend" in window;
      const land = () => {
        if (flight.current?.release !== release) return;
        const top = target();
        if (top !== null && Math.abs(top - main.scrollTop) > 1)
          main.scrollTo({ top, behavior: "instant" });
        release();
      };
      const check = () => {
        if (flight.current?.release !== release) return;
        const top = target();
        if (top !== null && Math.abs(top - main.scrollTop) > 1) {
          if (!still || main.scrollTop !== seen) {
            still = main.scrollTop === seen;
            seen = main.scrollTop;
            timer = window.setTimeout(check, 140);
            return;
          }
        }
        land();
      };
      const settle = () => {
        seen = main.scrollTop;
        still = false;
        window.clearTimeout(timer);
        timer = window.setTimeout(check, ended ? 1200 : 140);
      };
      const glide = () => {
        const top = target();
        if (top === null) return release();
        main.scrollTo({ top, behavior: "smooth" });
        if (ended) main.addEventListener("scrollend", land);
        main.addEventListener("scroll", settle, { passive: true });
        settle();
      };
      // Stopping a native smooth scroll takes another programmatic scroll: an instant one to where the reader is now.
      // It runs inside the reader's own wheel, touch, scrollbar or navigation-key event, before the browser applies
      // that input, so the input then moves the page from there. Other keys leave the jump alone.
      const cancel = () => {
        release();
        main.scrollTo({ top: main.scrollTop, behavior: "instant" });
      };
      const takeOver = (event: Event) => {
        if (event instanceof KeyboardEvent) {
          const control =
            event.target instanceof Element &&
            event.target.closest(
              "input, textarea, select, button, [contenteditable]",
            );
          if (!navigationKeys.has(event.key) || (event.key === " " && control))
            return;
        }
        // Only a press on the scroll container itself (its scrollbar) is a scroll; presses on content are not.
        if (event instanceof PointerEvent && event.target !== main) return;
        cancel();
      };
      function release() {
        if (flight.current?.release === release) flight.current = null;
        cancelAnimationFrame(frame);
        window.clearTimeout(timer);
        main!.removeEventListener("scrollend", land);
        main!.removeEventListener("scroll", settle);
        for (const type of takeOverEvents)
          main!.removeEventListener(type, takeOver);
      }
      flight.current = { letter, release, cancel };
      for (const type of takeOverEvents)
        main.addEventListener(type, takeOver, { passive: true });
      const screen = main.clientHeight;
      if (Math.abs(distance) > 2 * screen) {
        main.scrollTo({
          top: top - Math.sign(distance) * screen,
          behavior: "instant",
        });
        frame = requestAnimationFrame(glide);
      } else glide();
    },
    [reduced, reading, drawThrough],
  );
  // A change of search, filters or order replaces the list under a jump: the jump stops where the reader is.
  useEffect(() => () => flight.current?.cancel(), [filters]);
  useEffect(() => {
    const main = scroller();
    if (!main) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setStuck(main.scrollTop > 40);
        if (flight.current) return;
        // At the very end the last sections cannot reach the toolbar line. A letter the reader chose there stays
        // chosen while its section is still on screen below the toolbar; otherwise the position decides.
        const line = toolbarHeight() + 12;
        const atEnd =
          main.scrollTop >= main.scrollHeight - main.clientHeight - 2;
        const chosen = atEnd && pinned.current;
        if (chosen) {
          const section = main.querySelector(`[data-sec="${chosen}"]`);
          const box = section?.getBoundingClientRect();
          const top = main.getBoundingClientRect().top;
          if (
            box &&
            onScreenBelow(
              { top: box.top - top, bottom: box.bottom - top },
              line,
              main.clientHeight,
            )
          ) {
            reading.set(chosen);
            return;
          }
        }
        if (!atEnd) pinned.current = null;
        const found = sectionAt(main, line);
        if (found) reading.set(found);
      });
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      main.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
      flight.current?.release();
    };
  }, [reading]);
  function changeView(apply: () => void) {
    // A view or density change re-anchors on the letter being read (the one asked for, during a jump).
    flight.current?.cancel();
    anchor.current = stuck && byName ? reading.get() : null;
    if (anchor.current) drawThrough(anchor.current);
    apply();
  }
  useLayoutEffect(() => {
    const letter = anchor.current;
    anchor.current = null;
    if (!letter) return;
    const main = scroller();
    const section = main?.querySelector<HTMLElement>(`[data-sec="${letter}"]`);
    if (main && section)
      main.scrollTop =
        section.getBoundingClientRect().top -
        main.getBoundingClientRect().top +
        main.scrollTop -
        toolbarHeight();
  }, [view, effectiveDensity]);
  // Once shown, the first-visit notice stays until the screen is left. Removing it at the first registration moved
  // the whole grid up by its height, under the pointer that had just pressed +.
  const [onboarding, setOnboarding] = useState(false);
  const firstVisit =
    ready && variant === "mine" && stats.owned === 0 && !recoveryRequired;
  if (firstVisit && !onboarding) setOnboarding(true);

  if (!ready)
    return (
      <CollectionLoading
        message="Preparing collection view…"
        variant={variant}
      />
    );

  const filterBody = (
    <FilterPanelBody
      filters={filters}
      onChange={patchFilters}
      counts={counts}
      showOwnership={false}
      showAwakening={showAwakening}
      density={view === "codex" ? effectiveDensity : undefined}
      onDensity={(next) => changeView(() => setDensity(next))}
      overlay
      onClose={() => setSheet(null)}
      onClear={clearFilters}
      clearDisabled={chips.length === 0}
      presentElements={presentElements}
      presentWeapons={presentWeapons}
    />
  );
  const resultLabel = `${ordered.length} ${ordered.length === 1 ? "companion" : "companions"} · ${visible.length} ${visible.length === 1 ? "form" : "forms"}`;
  const emptyCodex = firstVisit || (onboarding && !recoveryRequired);
  const summaryProps = {
    owned: stats.owned,
    total: forms.length,
    companionsDone: stats.done,
    companions: identities.length,
    awakening: stats.awakening,
    showAwakening,
    awakeningUnknown: variant === "shared" && sharedPrivacy === undefined,
    stages: stats.stages,
    percent,
  };

  return (
    <div className={collectionFrame}>
      <GridFlip flipKey={flipKey} />
      <div className="ef-volume" inert={details ? true : undefined}>
        {recoveryRequired && (
          <InlineNotice
            tone="warning"
            title="Your saved collection could not be opened"
            actions={
              <>
                <Button onClick={() => fileInput.current?.click()}>
                  Import a backup
                </Button>
                <Button
                  onClick={() =>
                    setReplacement({ collection: "empty", file: "" })
                  }
                >
                  Start over
                </Button>
              </>
            }
          >
            The unreadable data was left untouched. Replacing it is always
            confirmed first.
          </InlineNotice>
        )}
        {issue && <InlineNotice tone="error">{issue}</InlineNotice>}
        {error && (
          <InlineNotice tone="error" onDismiss={() => setError(null)}>
            {error}
          </InlineNotice>
        )}
        {readOnly && (
          <div className="flex flex-wrap items-center gap-2.5 rounded-md border border-[color-mix(in_oklab,var(--ef-info)_35%,transparent)] bg-info-tint px-3 py-2.5">
            <Lock
              size={17}
              strokeWidth={1.9}
              aria-hidden="true"
              className="shrink-0 text-info"
            />
            <span className="min-w-[200px] flex-1 font-sans text-[14px] text-text-2">
              <strong className="font-semibold text-text">
                Read-only snapshot.
              </strong>{" "}
              {variant === "preview"
                ? "This is what people you share with will see. Nothing here changes your collection."
                : sharedNote(sharedMeta)}
            </span>
            {variant === "preview" ? (
              <Button className="h-10 px-3 text-[14px]" onClick={onOpenMine}>
                Back to my collection
              </Button>
            ) : (
              <a
                className={buttonClass("secondary", "h-10 px-3 text-[14px]")}
                href={sharedReturnHref}
              >
                Open my collection
              </a>
            )}
          </div>
        )}

        <div className="ef-title">
          <header className="contents">
            <CollectionHeading variant={variant} owner={sharedMeta?.name} />
            {variant === "mine" && (
              <div className="ef-tools flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-label="Import or export"
                  onClick={() => setSheet("io")}
                  className={buttonClass(
                    "secondary",
                    "max-md:w-11 max-md:px-0 md:px-3.5",
                  )}
                >
                  <PathIcon d={paths.importExport} size={18} />
                  <span className="max-md:sr-only">Import / Export</span>
                </button>
                <button
                  type="button"
                  aria-label="Share collection"
                  onClick={() => setSheet("share")}
                  className={primaryClass}
                >
                  <PrimaryFrame />
                  <Share2 size={17} strokeWidth={1.8} aria-hidden="true" />
                  Share
                </button>
                {onRefreshCloud && (
                  <Button
                    aria-label="Refresh cloud"
                    title="Refresh cloud"
                    disabled={refreshDisabled}
                    className="w-11 px-0"
                    onClick={onRefreshCloud}
                    icon={<RefreshCw size={16} aria-hidden="true" />}
                  />
                )}
              </div>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              onChange={(event) => void selectImport(event)}
              hidden
            />
          </header>
          <button
            className="ef-counts"
            type="button"
            title="Collection progress and element medals"
            aria-haspopup="dialog"
            aria-label={`Collection progress · ${stats.owned} of ${forms.length} forms owned`}
            onClick={() => setSheet("progress")}
          >
            <span>
              <b>{stats.owned}</b> / {forms.length} <small>Forms owned</small>
            </span>
            <span>
              <b>{stats.done}</b> / {identities.length}{" "}
              <small>Companions complete</small>
            </span>
            <span className="ef-meter">
              <span style={{ width: percent + "%" }} />
            </span>
            {showAwakening && (
              <span>
                <StarGlyph size={17} /> <b>{stats.awakening.awakenedTotal}</b>{" "}
                <small>Awakened</small>
              </span>
            )}
          </button>
        </div>
        <p className="font-sans text-small text-text-3">
          Catalog partial, reviewed {reviewedOn(catalogStatus.reviewed)} against
          game version {catalogStatus.gameVersion}.{" "}
          <Link
            href="/credits#accuracy"
            className="underline underline-offset-2 hover:text-text"
          >
            What is checked
          </Link>
        </p>
        {unknownOwned.length > 0 && (
          <InlineNotice tone="info">
            <details>
              <summary className="min-h-6 cursor-pointer font-semibold text-text">
                {unknownOwned.length} owned{" "}
                {unknownOwned.length === 1 ? "form is" : "forms are"} outside
                this catalog
              </summary>
              <ul className="mt-1 list-inside list-disc">
                {unknownOwned.map((id) => {
                  const progress = progressFor(collection, id);
                  return (
                    <li key={id}>
                      {id}
                      {progress?.rarity ? ` · ${progress.rarity}★` : ""}
                      {progress?.stellar ? " · Stellar Awakening recorded" : ""}
                    </li>
                  );
                })}
              </ul>
            </details>
          </InlineNotice>
        )}

        {emptyCodex && (
          <section className="ef-onboarding flex flex-wrap items-center justify-between gap-1 text-sm text-text-2">
            <p>
              Use + to record ownership. Open a portrait to see progression.
            </p>
            <Button onClick={() => setSheet("io")}>Import a backup</Button>
          </section>
        )}

        {sheet === "progress" && (
          <Dialog title="Collection progress" onClose={() => setSheet(null)}>
            <CompletionSummary compact={false} {...summaryProps} />
            <ElementMedals
              forms={forms}
              owned={ownedId}
              selected={filters.elements}
              onToggle={(element) => {
                setSheet(null);
                patchFilters({
                  elements: filters.elements.includes(element)
                    ? filters.elements.filter((value) => value !== element)
                    : [...filters.elements, element],
                });
              }}
            />
          </Dialog>
        )}

        <div
          role="search"
          style={{
            boxShadow: stuck
              ? "0 1px 0 var(--ef-border), 0 8px 16px -12px rgba(0,0,0,0.35)"
              : "0 1px 0 transparent",
          }}
          className={cn(
            "ef-toolbar",
            "sticky top-0 z-[5] bg-[color-mix(in_oklab,var(--ef-canvas)_94%,transparent)] backdrop-blur-sm transition-shadow duration-base",
          )}
        >
          <SearchField
            label="Search companions"
            placeholder="Name or alias"
            value={filters.search}
            onChange={(search) => patchFilters({ search })}
            className="min-w-0 flex-1"
          />
          <SegmentedControl
            label="Ownership"
            value={filters.status}
            height={38}
            onChange={(status) => patchFilters({ status })}
            options={[
              { value: "all", label: "All", count: counts.all },
              { value: "owned", label: "Owned", count: counts.owned },
              {
                value: "missing",
                label: readOnly ? "Not listed" : "Missing",
                count: counts.missing,
              },
            ]}
            className="ef-status"
          />
          <button
            type="button"
            aria-label={`Filters${activeCount ? `, ${activeCount} active` : ""}`}
            aria-expanded={sheet === "filters"}
            aria-haspopup="dialog"
            onClick={() => setSheet("filters")}
            className="relative flex h-11 min-w-11 flex-none items-center justify-center gap-2 rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] font-semibold text-text transition-colors duration-fast hover:bg-secondary"
          >
            <PathIcon d={paths.sliders} size={18} />
            <span className="max-[365px]:sr-only">Filters</span>
            {activeCount > 0 && (
              <span
                aria-hidden="true"
                className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-owned px-[5px] text-[11.5px] font-semibold text-on-owned"
              >
                {activeCount}
              </span>
            )}
          </button>
          <ViewSwitcher
            view={view}
            large={large}
            onView={(next) => changeView(() => setView(next))}
          />
        </div>

        <ActiveFilters
          chips={chips}
          onChange={patchFilters}
          onClear={clearFilters}
        />

        <div className="ef-index">
          <span
            role="status"
            aria-live="polite"
            className="font-sans text-[13px] font-medium text-text-3"
          >
            {resultLabel}
          </span>
          {byName && visible.length > 0 && (
            <button
              type="button"
              onClick={() => setSheet("letters")}
              aria-label="Jump to letter"
            >
              A–Z
            </button>
          )}
          {view === "codex" && (
            <div className="order-2">
              <SegmentedControl
                variant="view"
                label="Codex density"
                value={effectiveDensity}
                options={[
                  {
                    value: "compact",
                    label: "List",
                    hideLabel: !large,
                    icon: <PathIcon d={paths.list} size={17} />,
                  },
                  {
                    value: "comfortable",
                    label: "Cards",
                    hideLabel: !large,
                    icon: <PathIcon d={paths.cardStack} size={17} />,
                  },
                ]}
                onChange={(next) => changeView(() => setDensity(next))}
              />
            </div>
          )}
          {variant === "mine" &&
            markOwned &&
            narrowed &&
            missingShown.length > 0 &&
            medium && (
              <button
                type="button"
                disabled={searchStale}
                onClick={() => {
                  const change = markOwned(missingShown.map((form) => form.id));
                  if (change)
                    announce(
                      `${count(missingShown.length, "form")} recorded.`,
                      change,
                    );
                }}
                className="h-8 rounded-sm px-2.5 font-sans text-[13.5px] font-semibold text-owned-ink hover:bg-owned-tint disabled:opacity-45"
              >
                Mark {missingShown.length} shown as owned
              </button>
            )}
        </div>

        <div className={collectionRosterRow}>
          <div
            key={view}
            className="@container flex min-w-0 flex-1 flex-col gap-5"
          >
            {visible.length === 0 && (
              <div className="flex flex-col items-center gap-2.5 px-4 py-12 text-center">
                <Search
                  size={40}
                  strokeWidth={1.4}
                  aria-hidden="true"
                  className="text-border-deco"
                />
                <h2 className="font-serif text-[20px] font-normal">
                  No companions match
                </h2>
                <p className="max-w-[36ch] font-sans text-[14px] text-text-2">
                  Try a different name or remove a filter. Alter names like
                  “Moonlight Flower” are searchable too.
                </p>
                <Button
                  className="mt-1 px-4"
                  onClick={() =>
                    setFilters({ ...emptyFilters(readOnly), status: "all" })
                  }
                >
                  Clear filters
                </Button>
              </div>
            )}
            {view === "codex" &&
            effectiveDensity === "compact" &&
            navList.length ? (
              <EditorialIndex
                sections={gridSections}
                selected={selectedId}
                onSelect={setSelectedId}
                actions={actions}
                portraitFor={portraitFor}
                owned={ownedId}
                stellar={(id) => visibleProgress(id)?.stellar}
                // Decided from the whole catalogue, not the filtered list, so the columns do not move when a filter hides
                // the only rows that carry a star.
                reserveStar={
                  !readOnly ||
                  forms.some(
                    (form) =>
                      ownedId(form.id) &&
                      visibleProgress(form.id)?.stellar !== undefined,
                  )
                }
                points={(id) =>
                  !readOnly || sharedPrivacy?.points !== false
                    ? pointsFor(collection, id)
                    : undefined
                }
                index={catalogIndex}
              />
            ) : view === "codex" ? (
              <>
                {recordSections.map((section) => (
                  <section
                    key={section.letter || "all"}
                    data-sec={section.letter}
                    id={letterId(section.letter)}
                    tabIndex={-1}
                    className={collectionSection}
                  >
                    <div className={recordGrid(effectiveDensity)}>
                      {section.items.map((identity) => (
                        <CharacterRecord
                          key={identity.id}
                          identity={identity}
                          visible={visibleByIdentity.get(identity.id) ?? []}
                          density={effectiveDensity}
                          expanded={expanded.has(identity.id)}
                          onExpand={onExpand}
                          progress={collection.forms}
                          points={pointsFor(collection, identity.id)}
                          portraitSrc={portraitFor(
                            identity.forms.find((form) => form.portrait) ??
                              identity.forms[0],
                            effectiveDensity === "comfortable"
                              ? "card"
                              : "thumbnail",
                          )}
                          portraitOf={recordPortraitOf}
                          thumbnailOf={portraitFor}
                          load={
                            identity.id === ordered[0]?.id
                              ? "lead"
                              : identity.id === ordered[1]?.id
                                ? "eager"
                                : "lazy"
                          }
                          actions={actions}
                        />
                      ))}
                    </div>
                  </section>
                ))}
                {moreRecords && <MoreRecords drawn={limit} onNear={drawMore} />}
              </>
            ) : (
              <ul className="ef-gallery">
                {gridSections.map((section, s) =>
                  section.items.map((form, i) => (
                    <li
                      key={form.id}
                      {...(i === 0
                        ? {
                            "data-sec": section.letter,
                            id: letterId(section.letter),
                            tabIndex: -1,
                          }
                        : {})}
                    >
                      <PortraitTile
                        form={form}
                        load={tileLoad(gridSections, s, i)}
                        progress={visibleProgress(form.id)}
                        points={
                          !readOnly || sharedPrivacy?.points !== false
                            ? pointsFor(collection, form.identityId)
                            : undefined
                        }
                        portraitSrc={portraitFor(form, "card")}
                        fallbackSrc={portraitFor(form)}
                        confirmed={
                          progressFor(backup, form.id)?.stellar === true &&
                          progressFor(backup, form.id)?.owned === true
                        }
                        actions={actions}
                      />
                    </li>
                  )),
                )}
              </ul>
            )}
          </div>
        </div>
        {stuck && byName && visible.length > 0 && (
          <div className="ef-rail">
            <TrackedRail
              store={reading}
              top={0}
              available={letters}
              onJump={jump}
            />
          </div>
        )}
        <Credits catalog={catalog} />
      </div>

      <ToastRegion toast={toast} onDismiss={() => setToast(null)} />

      {sheet === "letters" && (
        <TrackedLetterSheet
          store={reading}
          available={letters}
          onJump={jump}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "filters" && (
        <Dialog
          serif={false}
          title="Filter & sort"
          placement={medium ? "right" : "bottom"}
          onClose={() => setSheet(null)}
        >
          {filterBody}
        </Dialog>
      )}
      {sheet === "io" && (
        <ImportExportDialog
          owned={
            Object.values(backup.forms).filter((form) => form.owned).length
          }
          awakened={
            Object.values(backup.forms).filter(
              (form) => form.owned && form.stellar,
            ).length
          }
          confirmedOnly={Boolean(confirmedCollection)}
          onExport={() => {
            download();
            setSheet(null);
          }}
          onImport={() => fileInput.current?.click()}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "share" &&
        (hostedShare ? (
          <HostedShareDialog
            {...hostedShare}
            catalog={catalog}
            onClose={() => setSheet(null)}
          />
        ) : (
          <ShareDialog
            snapshot={shareSnapshot}
            confirmedOnly={Boolean(confirmedCollection)}
            localCatalog={catalog.scope === "local"}
            includeAwakenings={includeAwakenings}
            onIncludeAwakenings={(value) => onIncludeAwakenings?.(value)}
            onClose={() => setSheet(null)}
            onExport={download}
            onPreview={() => {
              setSheet(null);
              onPreviewShared?.();
            }}
          />
        ))}
      {details && (
        <CharacterDetail
          key="detail"
          form={details}
          counterpart={
            counterparts.length === 1 ? counterparts[0].forms[0] : undefined
          }
          siblings={
            identities.find((identity) => identity.id === details.identityId)
              ?.forms ?? [details]
          }
          progressOf={(id) => progressFor(collection, id)}
          portraitOf={(form, variant) => portraitFor(form, variant)}
          actions={actions}
          backLabel={
            variant === "mine"
              ? "My Collection"
              : variant === "preview"
                ? "Preview"
                : "Shared view"
          }
          position={(() => {
            const ids = trail?.ids ?? [];
            const at = ids.indexOf(details.id);
            return at < 0
              ? ""
              : [at + 1, ids.length]
                  .map((n) => String(n).padStart(2, "0"))
                  .join(" / ");
          })()}
          canStep={
            (trail?.ids.length ?? 0) > 1 &&
            (trail?.ids.includes(details.id) ?? false)
          }
          onBack={() => closeDetails(details)}
          onStep={(direction) => {
            const ids = trail?.ids ?? [];
            const at = ids.indexOf(details.id);
            if (at < 0 || ids.length < 2) return;
            const next =
              forms[
                catalogIndex.get(
                  ids[(at + direction + ids.length) % ids.length],
                ) ?? -1
              ];
            if (next) setDetails(next);
          }}
          onPick={setDetails}
          provenance={catalog.provenance}
          points={pointsFor(collection, details.identityId)}
          shared={variant === "shared"}
          privacy={sharedPrivacy}
          editorCloud={editorCloud}
          onUpdate={
            update
              ? (edit) => {
                  const change = update(edit);
                  if (change)
                    announce(
                      edit.kind === "points"
                        ? "Points updated."
                        : "Progression updated.",
                      change,
                    );
                  return !!change;
                }
              : undefined
          }
        />
      )}
      {replacement && replace && (
        <ReplaceDialog
          mode={replacement.collection === "empty" ? "empty" : "import"}
          recovery={recoveryRequired}
          current={replacement.reviewed?.collection ?? collection}
          incoming={
            replacement.collection === "empty"
              ? emptyCollection
              : replacement.collection
          }
          fileName={replacement.file || "edenforge-collection.json"}
          catalogIds={formIds}
          busy={replacing}
          blocked={replacementBlocked}
          onReviewLatest={
            replacement.reviewed &&
            replacement.reviewed.revision !== confirmedRevision
              ? () => {
                  if (confirmedRevision !== undefined)
                    setReplacement({
                      ...replacement,
                      reviewed: {
                        revision: confirmedRevision,
                        collection: backup,
                      },
                    });
                }
              : undefined
          }
          onCancel={() => {
            if (!replacing) setReplacement(null);
          }}
          onConfirm={async () => {
            if (
              replacementBlocked ||
              replacement.reviewed?.revision !== confirmedRevision
            )
              return;
            setReplacing(true);
            const result = await replace(
              replacement.collection === "empty"
                ? emptyCollection
                : replacement.collection,
              replacement.reviewed?.revision,
            );
            setReplacing(false);
            if (confirmedCollection && result !== "saved") {
              setReplacement(null);
              setError(
                "The cloud backup could not be imported. Review the latest collection before trying again.",
              );
              return;
            }
            setReplacement(null);
            setError(null);
            // A replacement starts a new collection generation in the store, so earlier undo actions no longer apply.
            setToast(null);
            if (result === "saved")
              announce(
                recoveryRequired
                  ? "Browser storage recovered."
                  : "Collection imported.",
              );
            else if (result === "unsaved")
              setError(
                "Collection imported into this tab only. Browser storage could not save it.",
              );
          }}
        />
      )}
    </div>
  );
}
