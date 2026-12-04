"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { motion, useReducedMotion } from "motion/react";
import { Lock, Search, Share2 } from "lucide-react";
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
import { CharacterRecord } from "../../components/codex/record";
import {
  PortraitTile,
  labelFor,
  type FormActions,
} from "../../components/codex/forms";
import {
  AlphabetRail,
  CompletionSummary,
  LetterHeading,
  LetterSheet,
  ViewSwitcher,
  letterId,
} from "../../components/codex/navigation";
import { Symbol } from "../../components/brand/brand";
import { PathIcon } from "../../components/icons";
import { paths } from "../../components/icon-paths";
import { cn } from "../../lib/cn";
import { useIsLarge, useIsMedium, useMediaQuery } from "../../lib/hooks";
import { t } from "../../lib/motion";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import { groupIdentities, sectionByLetter, type Identity } from "./identities";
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
  ProgressDialog,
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
  type FormProgress,
} from "./model";
import { usePreferences } from "./preferences";
import { useSpike } from "../../spike/store";
import type { Replacement } from "./store";

type Props = {
  /** mine: editable. preview: read-only view of your own snapshot. shared: someone else's snapshot from a link. */
  variant: "mine" | "preview" | "shared";
  catalog: Catalog;
  collection: Collection;
  issue?: string | null;
  recoveryRequired?: boolean;
  toggle?: (id: string) => Change | null;
  awaken?: (id: string, awakened: boolean) => Change | null;
  markOwned?: (ids: string[]) => Change | null;
  update?: (
    id: string,
    identityId: string,
    patch: Partial<FormProgress>,
    points: number | undefined,
  ) => Change | null;
  undo?: (change: Change) => "undone" | "conflict" | "unavailable";
  replace?: (collection: Collection) => Replacement;
  includeAwakenings?: boolean;
  onIncludeAwakenings?: (value: boolean) => void;
  onPreviewShared?: () => void;
  onOpenMine?: () => void;
};

const toolbarHeight = 68;

/** SPIKE: record columns per desktop layout option. A keeps the approved single column (two-up when compact). */
function recordColumns(
  layout: "a" | "b" | "c",
  density: "compact" | "comfortable",
) {
  if (layout === "c")
    return density === "compact"
      ? "[grid-template-columns:repeat(auto-fill,minmax(400px,1fr))]"
      : "[grid-template-columns:repeat(auto-fill,minmax(540px,1fr))]";
  if (density === "compact") return "@[680px]:grid-cols-2";
  return layout === "b" ? "@[860px]:grid-cols-2" : "";
}

export function CollectionScreen({
  variant,
  catalog,
  collection,
  issue,
  recoveryRequired = false,
  toggle,
  awaken,
  markOwned,
  update,
  undo,
  replace,
  includeAwakenings = true,
  onIncludeAwakenings,
  onPreviewShared,
  onOpenMine,
}: Props) {
  const readOnly = variant !== "mine";
  const reduced = useReducedMotion() ?? false;
  const large = useIsLarge();
  const medium = useIsMedium();
  const extraLarge = useMediaQuery("(min-width: 80rem)");
  const { view, density, setView, setDensity, ready } = usePreferences();
  const layout = useSpike((state) => state.layout);
  const effectiveDensity =
    density === "auto" ? (large ? "comfortable" : "compact") : density;

  const [filters, setFilters] = useState<Filters>(() => emptyFilters(readOnly));
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheet, setSheet] = useState<
    "filters" | "letters" | "io" | "share" | null
  >(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [details, setDetails] = useState<Form | null>(null);
  const [replacement, setReplacement] = useState<{
    collection: Collection | "empty";
    file: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState("A");
  const [stuck, setStuck] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const toastId = useRef(0);
  const anchor = useRef<string | null>(null);

  useEffect(() => {
    void usePreferences.persist.rehydrate();
  }, []);

  const { forms } = catalog;
  const deferredSearch = useDeferredValue(filters.search);
  const searchStale = deferredSearch !== filters.search;
  const term = deferredSearch.trim().toLocaleLowerCase("en");
  const portraitRoot =
    catalog.scope === "local" ? "/local-catalog/portraits" : "/portraits";
  const identities = useMemo(() => groupIdentities(forms), [forms]);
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
    (form: Form) =>
      form.portrait
        ? `${portraitRoot}/${form.id}.webp?v=${catalog.version}`
        : null,
    [portraitRoot, catalog.version],
  );

  // Statistics come from the real catalog and the player's recorded progression.
  const stats = useMemo(() => {
    const isOwned = (id: string) => collection.forms[id]?.owned === true;
    const owned = forms.filter((form) => isOwned(form.id)).length;
    const awakened = forms.filter(
      (form) => isOwned(form.id) && collection.forms[form.id]?.stellar,
    ).length;
    const done = identities.filter((identity) =>
      identity.forms.every((form) => isOwned(form.id)),
    ).length;
    const verified = forms.filter((form) => form.stellar === true).length;
    const unconfirmed = forms.filter(
      (form) => form.stellar === undefined,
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
      awakened,
      done,
      verified,
      unconfirmed,
      stages: [
        stage("NS", "NS", styleLabels.NS, (form) => form.style === "NS"),
        stage("AS", "AS", styleLabels.AS, (form) => form.style === "AS"),
        stage("ES", "ES", styleLabels.ES, (form) => form.style === "ES"),
        stage("Alter", "Alter", "Alter forms", (form) =>
          form.style.startsWith("AC"),
        ),
      ],
    };
  }, [forms, identities, collection.forms]);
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
          awakened: progress?.owned === true && progress.stellar === true,
        });
      }),
    [forms, filters, term, collection.forms],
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
    const ratio = (identity: Identity) =>
      identity.forms.filter((form) => collection.forms[form.id]?.owned).length /
      identity.forms.length;
    const first = (identity: Identity) =>
      Math.min(...identity.forms.map((form) => catalogIndex.get(form.id) ?? 0));
    if (filters.sort === "least")
      return [...list].sort(
        (a, b) => ratio(a) - ratio(b) || a.name.localeCompare(b.name, "en"),
      );
    if (filters.sort === "catalog")
      return [...list].sort((a, b) => first(a) - first(b));
    return list;
  }, [
    identities,
    visibleByIdentity,
    filters.sort,
    collection.forms,
    catalogIndex,
  ]);
  const byName = filters.sort === "name";
  const sections = useMemo(
    () =>
      byName
        ? sectionByLetter(ordered, (identity) => identity.letter)
        : [{ letter: "", items: ordered }],
    [ordered, byName],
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
  const letters = useMemo(
    () => new Set(sections.map((section) => section.letter)),
    [sections],
  );
  const sectionMeta = (items: Identity[]) =>
    `${items.length} ${items.length === 1 ? "companion" : "companions"} · ${
      items.filter((identity) =>
        identity.forms.every((form) => collection.forms[form.id]?.owned),
      ).length
    } complete`;

  const defaultStatus = readOnly ? "owned" : "all";
  const chips = activeChips(filters, readOnly);
  const activeCount =
    chips.length -
    (filters.status !== defaultStatus ? 1 : 0) +
    (!large && filters.status !== defaultStatus ? 1 : 0);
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
    (message: string, change?: Change | null) => {
      toastId.current += 1;
      const id = toastId.current;
      setToast({
        id,
        message,
        action:
          change && undo
            ? {
                label: "Undo",
                run: () => {
                  const result = undo(change);
                  toastId.current += 1;
                  setToast(
                    result === "undone"
                      ? { id: toastId.current, message: "Change undone." }
                      : {
                          id: toastId.current,
                          tone: "error",
                          message:
                            "Could not undo: this record changed since. Nothing was overwritten.",
                        },
                  );
                },
              }
            : undefined,
      });
    },
    [undo],
  );
  useEffect(() => {
    if (!toast) return;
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
      if (!change) return;
      announce(
        change.forms[id]?.after?.owned
          ? `${nameOf(id)} recorded.`
          : `${nameOf(id)} removed. Rarity and awakening notes are kept.`,
        change,
      );
    },
    [toggle, announce, nameOf],
  );
  const onAwaken = useCallback(
    (id: string, awakened: boolean) => {
      const change = awaken?.(id, awakened);
      if (!change) return;
      announce(
        !awakened
          ? `Awakening cleared · ${nameOf(id)}`
          : change.forms[id]?.before?.owned
            ? `Stellar Awakening · ${nameOf(id)}`
            : `Recorded and awakened · ${nameOf(id)}`,
        change,
      );
    },
    [awaken, announce, nameOf],
  );
  const actions = useMemo<FormActions>(
    () => ({ readOnly, onToggle, onAwaken, onDetails: setDetails }),
    [readOnly, onToggle, onAwaken],
  );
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
      new Blob([exportCollection(collection)], { type: "application/json" }),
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
  const jump = useCallback(
    (letter: string) => {
      const main = scroller();
      const section = main?.querySelector<HTMLElement>(
        `[data-sec="${letter}"]`,
      );
      if (!main || !section) return;
      const top =
        section.getBoundingClientRect().top -
        main.getBoundingClientRect().top +
        main.scrollTop -
        toolbarHeight;
      main.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
      document.getElementById(letterId(letter))?.focus({ preventScroll: true });
      setCurrent(letter);
    },
    [reduced],
  );
  useEffect(() => {
    const main = scroller();
    if (!main) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const top = main.getBoundingClientRect().top;
        let found: string | null = null;
        for (const section of main.querySelectorAll<HTMLElement>(
          "[data-sec]",
        )) {
          if (section.getBoundingClientRect().top - top <= toolbarHeight + 12)
            found = section.dataset.sec ?? null;
        }
        if (found) setCurrent(found);
        setStuck(main.scrollTop > 40);
      });
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      main.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
  function changeView(apply: () => void) {
    anchor.current = current;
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
        toolbarHeight;
  }, [view, effectiveDensity]);

  if (!ready) return null;

  const inlineFilters = extraLarge && panelOpen;
  const viewKey = view === "grid" ? "grid" : effectiveDensity;
  const filterBody = (overlay: boolean) => (
    <FilterPanelBody
      filters={filters}
      onChange={patchFilters}
      counts={counts}
      showOwnership={!large}
      density={!large && view === "codex" ? effectiveDensity : undefined}
      onDensity={(next) => changeView(() => setDensity(next))}
      overlay={overlay}
      onClose={() => setSheet(null)}
      onClear={clearFilters}
      clearDisabled={chips.length === 0}
      presentElements={presentElements}
      presentWeapons={presentWeapons}
    />
  );
  const resultLabel = `${ordered.length} ${ordered.length === 1 ? "companion" : "companions"} · ${visible.length} forms`;
  const emptyCodex =
    variant === "mine" && stats.owned === 0 && !recoveryRequired;
  const summaryProps = {
    owned: stats.owned,
    total: forms.length,
    companionsDone: stats.done,
    companions: identities.length,
    awakened: stats.awakened,
    verifiedEligible: stats.verified,
    unconfirmed: stats.unconfirmed,
    stages: stats.stages,
    percent,
  };

  return (
    <div className="flex min-h-full w-full items-start justify-center">
      {inlineFilters && (
        <aside
          aria-label="Filter and sort"
          className={cn(
            "sticky top-3 ml-8 mt-5 hidden max-h-[calc(100dvh-24px)] flex-none flex-col gap-5 overflow-y-auto rounded-lg border border-border bg-surface p-5 xl:flex",
            layout === "c" ? "w-[264px]" : "w-[280px]",
          )}
        >
          <span className="font-sans text-[17px] font-semibold">
            Filter &amp; sort
          </span>
          {filterBody(false)}
        </aside>
      )}

      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-3 px-4 pb-12 pt-4 md:px-6 lg:px-8",
          { a: "max-w-[880px]", b: "max-w-[1360px]", c: "max-w-[1800px]" }[
            layout
          ],
        )}
      >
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
                : "Nothing here changes your own collection."}
            </span>
            {variant === "preview" ? (
              <Button className="h-10 px-3 text-[14px]" onClick={onOpenMine}>
                Back to my collection
              </Button>
            ) : (
              <a
                className={buttonClass("secondary", "h-10 px-3 text-[14px]")}
                href="#roster"
              >
                Open my collection
              </a>
            )}
          </div>
        )}

        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span
              className={cn(
                "hidden font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink",
                layout !== "c" && "md:block",
              )}
            >
              {readOnly
                ? variant === "preview"
                  ? "Preview"
                  : "Shared collection"
                : "Codex"}
            </span>
            <h1
              id="collection-title"
              className="font-serif text-[26px] font-semibold leading-[1.06] tracking-[-0.01em] md:text-[30px] lg:text-[34px]"
            >
              {variant === "mine" ? "My Collection" : "Shared Collection"}
            </h1>
          </div>
          {variant === "mine" && (
            <div className="flex gap-2">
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
                      {progress?.stellar ? " · Stellar Awakened" : ""}
                    </li>
                  );
                })}
              </ul>
            </details>
          </InlineNotice>
        )}

        <div className="md:hidden">
          <CompletionSummary compact {...summaryProps} />
        </div>
        <div className="hidden md:block">
          <CompletionSummary compact={false} {...summaryProps} />
        </div>

        {emptyCodex && (
          <section className="flex flex-wrap items-center gap-[18px] rounded-lg border border-dashed border-border-control bg-surface px-5 py-[18px]">
            <Symbol size={56} gold />
            <div className="flex min-w-[min(100%,16rem)] flex-1 flex-col gap-1">
              <h2 className="font-serif text-[20px] font-semibold">
                A codex waiting for its first page
              </h2>
              <p className="font-sans text-[15px] leading-normal text-text-2">
                Tap a form to record it, and the star beside it to record a
                Stellar Awakening. Everything saves on this device as you go.
              </p>
            </div>
            <Button onClick={() => setSheet("io")}>Import a backup</Button>
          </section>
        )}

        <div
          role="search"
          style={{
            boxShadow: stuck
              ? "0 1px 0 var(--ef-border), 0 8px 16px -12px rgba(0,0,0,0.35)"
              : "0 1px 0 transparent",
          }}
          className="sticky top-0 z-[5] -mx-4 flex items-center gap-2 bg-[color-mix(in_oklab,var(--ef-canvas)_94%,transparent)] px-4 py-3 backdrop-blur-sm transition-shadow duration-base md:-mx-6 md:px-6 lg:-mx-8 lg:px-8"
        >
          <SearchField
            label="Search companions"
            placeholder={
              medium ? "Search companions or Alter names" : "Search companions"
            }
            value={filters.search}
            onChange={(search) => patchFilters({ search })}
            className="min-w-0 flex-[1_1_180px]"
          />
          {large && (
            <SegmentedControl
              label="Ownership"
              value={filters.status}
              height={38}
              onChange={(status) => patchFilters({ status })}
              options={[
                { value: "all", label: "All", count: counts.all },
                { value: "owned", label: "Owned", count: counts.owned },
                { value: "missing", label: "Missing", count: counts.missing },
              ]}
              className="flex flex-none [&>button]:px-3"
            />
          )}
          <button
            type="button"
            aria-label={`Filters${activeCount ? `, ${activeCount} active` : ""}`}
            aria-expanded={extraLarge ? panelOpen : sheet === "filters"}
            aria-haspopup={extraLarge ? undefined : "dialog"}
            onClick={() =>
              extraLarge ? setPanelOpen((open) => !open) : setSheet("filters")
            }
            className="relative flex h-11 min-w-11 flex-none items-center justify-center gap-2 rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] font-semibold text-text transition-colors duration-fast hover:bg-secondary"
          >
            <PathIcon d={paths.sliders} size={18} />
            <span className="max-md:sr-only">Filters</span>
            {activeCount > 0 && (
              <span
                aria-hidden="true"
                className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-owned px-[5px] text-[11.5px] font-bold text-on-owned"
              >
                {activeCount}
              </span>
            )}
          </button>
          <ViewSwitcher
            view={view}
            density={effectiveDensity}
            large={large}
            onView={(next) => changeView(() => setView(next))}
            onDensity={(next) => changeView(() => setDensity(next))}
          />
        </div>

        <ActiveFilters
          chips={inlineFilters ? [] : chips}
          onChange={patchFilters}
          onClear={clearFilters}
        />

        {(medium || chips.length > 0 || filters.search) && (
          <div className="-mt-1.5 flex min-h-6 items-center justify-between gap-3">
            <span
              role="status"
              aria-live="polite"
              className="font-sans text-[13px] font-medium text-text-3"
            >
              {resultLabel}
            </span>
            {variant === "mine" &&
              markOwned &&
              narrowed &&
              missingShown.length > 0 &&
              medium && (
                <button
                  type="button"
                  disabled={searchStale}
                  onClick={() => {
                    const change = markOwned(
                      missingShown.map((form) => form.id),
                    );
                    if (change)
                      announce(
                        `${missingShown.length} forms recorded.`,
                        change,
                      );
                  }}
                  className="h-8 rounded-sm px-2.5 font-sans text-[13.5px] font-semibold text-owned-ink hover:bg-owned-tint disabled:opacity-45"
                >
                  Mark all shown as owned
                </button>
              )}
          </div>
        )}

        <div className="flex min-w-0 items-start gap-2">
          <motion.div
            key={viewKey}
            initial={{ opacity: 0, y: reduced ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={t(reduced).viewSwap}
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
                <h2 className="font-serif text-[20px] font-semibold">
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
            {view === "codex"
              ? sections.map((section) => (
                  <section
                    key={section.letter || "all"}
                    data-sec={section.letter}
                    className="flex min-w-0 flex-col gap-2.5"
                  >
                    {section.letter && (
                      <LetterHeading
                        letter={section.letter}
                        meta={sectionMeta(section.items)}
                        top={toolbarHeight}
                        touch={!large}
                        onOpenSheet={() => setSheet("letters")}
                      />
                    )}
                    <div
                      className={cn(
                        "grid gap-3",
                        effectiveDensity === "comfortable" &&
                          "gap-3.5 md:gap-5",
                        recordColumns(layout, effectiveDensity),
                      )}
                    >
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
                          )}
                          actions={actions}
                        />
                      ))}
                    </div>
                  </section>
                ))
              : gridSections.map((section) => (
                  <section
                    key={section.letter || "all"}
                    data-sec={section.letter}
                    className="flex min-w-0 flex-col gap-2.5"
                  >
                    {section.letter && (
                      <LetterHeading
                        letter={section.letter}
                        meta={sectionMeta(section.meta)}
                        top={toolbarHeight}
                        touch={!large}
                        onOpenSheet={() => setSheet("letters")}
                      />
                    )}
                    <ul className="m-0 grid list-none gap-2 p-0 [grid-template-columns:repeat(auto-fill,minmax(100px,1fr))] md:gap-3 md:[grid-template-columns:repeat(auto-fill,minmax(132px,1fr))]">
                      {section.items.map((form) => (
                        <li
                          key={form.id}
                          className="[contain-intrinsic-size:auto_170px] [content-visibility:auto]"
                        >
                          <PortraitTile
                            form={form}
                            progress={progressFor(collection, form.id)}
                            portraitSrc={portraitFor(form)}
                            actions={actions}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
          </motion.div>
          {byName && visible.length > 0 && (
            <AlphabetRail
              available={letters}
              current={current}
              top={toolbarHeight + 8}
              onJump={jump}
            />
          )}
        </div>
        <Credits catalog={catalog} />
      </div>

      <ToastRegion toast={toast} onDismiss={() => setToast(null)} />

      {sheet === "letters" && (
        <LetterSheet
          available={letters}
          current={current}
          onJump={jump}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "filters" && !extraLarge && (
        <Dialog
          serif={false}
          title="Filter & sort"
          placement={medium ? "right" : "bottom"}
          onClose={() => setSheet(null)}
        >
          {filterBody(true)}
        </Dialog>
      )}
      {sheet === "io" && (
        <ImportExportDialog
          owned={stats.owned}
          awakened={stats.awakened}
          onExport={() => {
            download();
            setSheet(null);
          }}
          onImport={() => fileInput.current?.click()}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "share" && (
        <ShareDialog
          collection={collection}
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
      )}
      {details && (
        <ProgressDialog
          key={details.id}
          form={details}
          progress={progressFor(collection, details.id)}
          points={pointsFor(collection, details.identityId)}
          onClose={() => setDetails(null)}
          onSave={
            update
              ? (patch, value) => {
                  const change = update(
                    details.id,
                    details.identityId,
                    patch,
                    value,
                  );
                  setDetails(null);
                  announce("Progression updated.", change);
                }
              : undefined
          }
        />
      )}
      {replacement && replace && (
        <ReplaceDialog
          mode={replacement.collection === "empty" ? "empty" : "import"}
          recovery={recoveryRequired}
          current={collection}
          incoming={
            replacement.collection === "empty"
              ? emptyCollection
              : replacement.collection
          }
          fileName={replacement.file || "edenforge-collection.json"}
          catalogIds={formIds}
          onCancel={() => setReplacement(null)}
          onConfirm={() => {
            const result = replace(
              replacement.collection === "empty"
                ? emptyCollection
                : replacement.collection,
            );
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
