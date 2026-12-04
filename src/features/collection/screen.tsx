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
import { Download, Link2, ListFilter, SearchX, Upload } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/dialog";
import { SearchField, SegmentedControl } from "../../components/ui/fields";
import {
  InlineNotice,
  ToastRegion,
  type ToastMessage,
} from "../../components/ui/feedback";
import { CharacterRecord } from "../../components/codex/record";
import { PortraitTile, type FormActions } from "../../components/codex/forms";
import {
  AlphabetRail,
  CompletionSummary,
  LetterHeading,
  LetterSheet,
  ViewSwitcher,
  jumpToLetter,
  letterId,
} from "../../components/codex/navigation";
import { cn } from "../../lib/cn";
import { useIsLarge, useIsMedium, useMediaQuery } from "../../lib/hooks";
import { t } from "../../lib/motion";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import { groupIdentities, sectionByLetter, letterFor } from "./identities";
import {
  ActiveFilters,
  FilterPanelContent,
  activeFilterCount,
  emptyFilters,
  matchesText,
  ownershipLabels,
  type Filters,
  type Ownership,
} from "./filters";
import { Credits, ProgressDialog, ReplaceDialog, ShareDialog } from "./dialogs";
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
import type { Replacement } from "./store";

type Props = {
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
};

export function CollectionScreen({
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
}: Props) {
  const readOnly = !toggle;
  const reduced = useReducedMotion() ?? false;
  const large = useIsLarge();
  const medium = useIsMedium();
  const extraLarge = useMediaQuery("(min-width: 80rem)");
  const { view, density, setView, setDensity, ready } = usePreferences();
  const effectiveDensity =
    density === "auto" ? (large ? "comfortable" : "compact") : density;

  const [filters, setFilters] = useState<Filters>(() => emptyFilters(readOnly));
  const [panelOpen, setPanelOpen] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [lettersOpen, setLettersOpen] = useState(false);
  const [details, setDetails] = useState<Form | null>(null);
  const [replacement, setReplacement] = useState<Collection | "empty" | null>(
    null,
  );
  const [sharing, setSharing] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const toastId = useRef(0);
  const anchor = useRef<string | null>(null);

  useEffect(() => {
    void usePreferences.persist.rehydrate();
  }, []);

  const { forms } = catalog;
  const term = useDeferredValue(filters.search.trim().toLocaleLowerCase("en"));
  const portraitRoot =
    catalog.scope === "local" ? "/local-catalog/portraits" : "/portraits";
  const identities = useMemo(() => groupIdentities(forms), [forms]);
  const formById = useMemo(
    () => new Map(forms.map((form) => [form.id, form])),
    [forms],
  );
  const formIds = useMemo(() => new Set(forms.map((form) => form.id)), [forms]);
  const portraitFor = useCallback(
    (form: Form) =>
      form.portrait
        ? `${portraitRoot}/${form.id}.webp?v=${catalog.version}`
        : null,
    [portraitRoot, catalog.version],
  );

  const owned = forms.filter((form) => progressFor(collection, form.id)?.owned);
  const awakened = owned.filter(
    (form) => progressFor(collection, form.id)?.stellar,
  ).length;
  const unknownOwned = Object.keys(collection.forms).filter(
    (id) => !formIds.has(id) && progressFor(collection, id)?.owned,
  );
  const percent =
    owned.length === forms.length
      ? 100
      : Math.min(99.9, Math.round((owned.length / forms.length) * 1000) / 10);

  const visible = useMemo(
    () =>
      forms.filter((form) => {
        if (
          filters.element &&
          !form.elements.some((value) => value === filters.element)
        )
          return false;
        if (filters.weapon && filters.weapon !== form.weapon) return false;
        if (filters.style && filters.style !== form.style) return false;
        const isOwned = collection.forms[form.id]?.owned ?? false;
        if (
          (filters.ownership === "owned" && !isOwned) ||
          (filters.ownership === "missing" && isOwned)
        )
          return false;
        return matchesText(form, term);
      }),
    [
      forms,
      filters.element,
      filters.weapon,
      filters.style,
      filters.ownership,
      term,
      collection.forms,
    ],
  );
  const visibleByIdentity = useMemo(() => {
    const map = new Map<string, Form[]>();
    for (const form of visible) {
      const list = map.get(form.identityId);
      if (list) list.push(form);
      else map.set(form.identityId, [form]);
    }
    return map;
  }, [visible]);
  const visibleIdentities = useMemo(
    () => identities.filter((identity) => visibleByIdentity.has(identity.id)),
    [identities, visibleByIdentity],
  );
  const sections = useMemo(
    () => sectionByLetter(visibleIdentities, (identity) => identity.letter),
    [visibleIdentities],
  );
  const gridSections = useMemo(
    () =>
      sectionByLetter(
        visibleIdentities.flatMap(
          (identity) => visibleByIdentity.get(identity.id) ?? [],
        ),
        (form) => letterFor(form.name),
      ),
    [visibleIdentities, visibleByIdentity],
  );
  const letters = useMemo(
    () => new Set(sections.map((section) => section.letter)),
    [sections],
  );

  const filterCount = activeFilterCount(filters, readOnly);
  const narrowed = filterCount > 0 || Boolean(term);
  const patchFilters = (patch: Partial<Filters>) =>
    setFilters((current) => ({ ...current, ...patch }));
  const clearFilters = () => setFilters(emptyFilters(readOnly));
  const missingShown = visible.filter(
    (form) => !progressFor(collection, form.id)?.owned,
  );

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
      return form
        ? `${form.alias && form.style.startsWith("AC") ? form.alias : form.name} · ${styleLabels[form.style]}`
        : id;
    },
    [formById],
  );
  const onToggle = useCallback(
    (id: string) => {
      const change = toggle?.(id);
      if (!change) return;
      announce(
        change.forms[id]?.after?.owned
          ? `Added ${nameOf(id)} to your collection.`
          : `Removed ${nameOf(id)} from your collection. Rarity and awakening notes are kept.`,
        change,
      );
    },
    [toggle, announce, nameOf],
  );
  const onAwaken = useCallback(
    (id: string, awakened: boolean) => {
      const change = awaken?.(id, awakened);
      if (!change) return;
      const entry = change.forms[id];
      announce(
        !awakened
          ? `Cleared Stellar Awakening for ${nameOf(id)}.`
          : entry?.before?.owned
            ? `Recorded Stellar Awakening for ${nameOf(id)}.`
            : `Added ${nameOf(id)} and recorded Stellar Awakening.`,
        change,
      );
    },
    [awaken, announce, nameOf],
  );
  const actions = useMemo<FormActions>(
    () => ({ readOnly, onToggle, onAwaken, onDetails: setDetails }),
    [readOnly, onToggle, onAwaken],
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
    announce("Collection exported.");
  }

  async function selectImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    try {
      if (file.size > maxCollectionBytes)
        throw new Error("This collection file is too large.");
      setReplacement(readCollection(await file.text()));
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The file could not be imported.",
      );
    }
  }

  function currentLetter() {
    let found: string | null = null;
    for (const heading of document.querySelectorAll<HTMLElement>(
      "h2[id^='letter-']",
    )) {
      if (heading.getBoundingClientRect().top > 180) break;
      found = heading.id.replace("letter-", "").replace("other", "#");
    }
    return found;
  }
  function changeView(apply: () => void) {
    anchor.current = currentLetter();
    apply();
  }
  useLayoutEffect(() => {
    if (anchor.current) {
      document
        .getElementById(letterId(anchor.current))
        ?.scrollIntoView({ block: "start" });
      anchor.current = null;
    }
  }, [view, effectiveDensity]);

  if (!ready) return null;

  const filterPanel = (showOwnership: boolean, densityControl: boolean) => (
    <FilterPanelContent
      forms={forms}
      filters={filters}
      onChange={patchFilters}
      showOwnership={showOwnership}
      density={
        densityControl && view === "codex" ? effectiveDensity : undefined
      }
      onDensity={(next) => changeView(() => setDensity(next))}
    />
  );
  const inlinePanel = extraLarge && panelOpen;
  const viewKey = view === "grid" ? "grid" : effectiveDensity;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pt-1">
        <div className="min-w-0">
          <p className="font-sans text-eyebrow font-semibold uppercase text-gold-ink">
            {readOnly ? "Read-only snapshot" : "Another Eden"}
          </p>
          <h1
            id="collection-title"
            className="mt-1 font-serif text-h1 font-semibold text-text"
          >
            {readOnly ? "Shared Collection" : "My Collection"}
          </h1>
          <p className="mt-1 font-sans text-small text-text-2">
            {catalog.scope === "local" ? "Local catalog" : "Public catalog"} ·{" "}
            {forms.length} playable forms · {identities.length} characters
          </p>
        </div>
        {readOnly ? (
          <a
            href="#roster"
            className="inline-flex min-h-11 items-center rounded-md border-[1.5px] border-border-control bg-secondary-action px-4 font-sans text-button font-semibold text-text hover:bg-secondary"
          >
            Open my collection
          </a>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              onClick={() => setSharing(true)}
              icon={<Link2 size={17} aria-hidden="true" />}
            >
              Share
            </Button>
            <Button
              onClick={download}
              icon={<Download size={16} aria-hidden="true" />}
            >
              Export
            </Button>
            <Button
              onClick={() => fileInput.current?.click()}
              icon={<Upload size={16} aria-hidden="true" />}
            >
              Import
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              onChange={(event) => void selectImport(event)}
              hidden
            />
          </div>
        )}
      </header>

      {readOnly && (
        <InlineNotice
          tone="info"
          title="You are viewing someone else's snapshot."
        >
          This page is read-only and never changes your own collection.
        </InlineNotice>
      )}
      {error && (
        <InlineNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </InlineNotice>
      )}
      {issue && <InlineNotice tone="error">{issue}</InlineNotice>}
      {recoveryRequired && (
        <InlineNotice
          tone="warning"
          title="Your saved collection could not be opened."
          actions={
            <>
              <Button onClick={() => fileInput.current?.click()}>
                Import a backup
              </Button>
              <Button onClick={() => setReplacement("empty")}>
                Start over
              </Button>
            </>
          }
        >
          The unreadable data was left untouched. Replacing it is always
          confirmed first.
        </InlineNotice>
      )}
      {unknownOwned.length > 0 && (
        <InlineNotice tone="info">
          <details>
            <summary className="min-h-6 cursor-pointer font-semibold text-text">
              {unknownOwned.length} owned{" "}
              {unknownOwned.length === 1 ? "form is" : "forms are"} outside this
              catalog
            </summary>
            {readOnly && (
              <p className="mt-1">
                This catalog can display full character details only for the
                forms it contains. The snapshot still includes the IDs below.
              </p>
            )}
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

      <CompletionSummary
        owned={owned.length}
        total={forms.length}
        awakened={awakened}
        percent={percent}
      />

      <div
        role="search"
        className="sticky top-[calc(3.5rem+var(--ef-safe-top))] z-20 -mx-4 flex items-center gap-2 border-b border-border bg-sunken/95 px-4 py-2 backdrop-blur-sm md:-mx-6 md:px-6 lg:top-0 lg:-mx-8 lg:px-8"
      >
        <SearchField
          label="Search characters"
          placeholder="Search characters…"
          value={filters.search}
          onChange={(search) => patchFilters({ search })}
          className="min-w-0 flex-1"
        />
        {large && (
          <SegmentedControl
            label="Ownership filter"
            value={filters.ownership}
            options={(Object.keys(ownershipLabels) as Ownership[]).map(
              (value) => ({ value, label: ownershipLabels[value] }),
            )}
            onChange={(ownership) => patchFilters({ ownership })}
          />
        )}
        <button
          type="button"
          aria-expanded={extraLarge ? panelOpen : undefined}
          aria-haspopup={extraLarge ? undefined : "dialog"}
          onClick={() =>
            extraLarge ? setPanelOpen((open) => !open) : setFiltersOpen(true)
          }
          className="relative inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border-[1.5px] border-border-control bg-secondary-action px-3 font-sans text-button font-semibold text-text hover:bg-secondary"
        >
          <ListFilter size={17} aria-hidden="true" />
          <span className="max-md:sr-only">Filters</span>
          {filterCount > 0 && (
            <span
              aria-label={`${filterCount} active`}
              className="grid min-w-5 place-items-center rounded-full bg-primary-bottom px-1 text-badge font-bold text-on-primary"
            >
              {filterCount}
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

      <div
        className={cn(
          "grid gap-6",
          inlinePanel && "xl:grid-cols-[280px_minmax(0,1fr)]",
        )}
      >
        {inlinePanel && (
          <aside
            aria-label="Filters"
            className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] self-start overflow-y-auto rounded-xl border border-border bg-surface p-4 shadow-ef-1 xl:block"
          >
            <h2 className="mb-4 font-serif text-h2 font-semibold">Filters</h2>
            {filterPanel(false, false)}
            {narrowed && (
              <Button
                variant="tertiary"
                className="mt-4"
                onClick={clearFilters}
              >
                Clear all
              </Button>
            )}
          </aside>
        )}
        <section aria-labelledby="forms-heading" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 id="forms-heading" className="sr-only">
              Character forms
            </h2>
            <ActiveFilters
              filters={filters}
              readOnly={readOnly}
              onChange={patchFilters}
              onClear={clearFilters}
            />
            <p
              role="status"
              className="ml-auto font-sans text-small text-text-2"
            >
              {visibleIdentities.length}{" "}
              {visibleIdentities.length === 1 ? "character" : "characters"} ·{" "}
              {visible.length} {visible.length === 1 ? "form" : "forms"}
            </p>
            {!readOnly && markOwned && narrowed && missingShown.length > 0 && (
              <Button
                variant="tertiary"
                onClick={() => {
                  const change = markOwned(missingShown.map((form) => form.id));
                  if (change)
                    announce(
                      `Marked ${missingShown.length} shown ${missingShown.length === 1 ? "form" : "forms"} as owned.`,
                      change,
                    );
                }}
              >
                Mark {missingShown.length} shown as owned
              </Button>
            )}
          </div>

          {visible.length === 0 ? (
            <div className="grid justify-items-center gap-3 rounded-xl border border-border bg-surface px-6 py-12 text-center">
              <SearchX size={26} aria-hidden="true" className="text-text-3" />
              <h3 className="font-serif text-h2 font-semibold">
                {filters.ownership === "owned" && !narrowed && filterCount === 1
                  ? "No owned forms in this catalog"
                  : "No matching character forms"}
              </h3>
              <p className="max-w-sm font-serif text-body-serif text-text-2">
                Try a different name or remove a filter.
              </p>
              <Button
                onClick={() => {
                  setFilters({ ...emptyFilters(readOnly), ownership: "all" });
                }}
              >
                Browse all forms
              </Button>
            </div>
          ) : (
            <div className="flex gap-3">
              <motion.div
                key={viewKey}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={t(reduced).viewSwap}
                className="@container min-w-0 flex-1"
              >
                {view === "codex"
                  ? sections.map((section) => (
                      <section
                        key={section.letter}
                        aria-label={`Characters starting with ${section.letter}`}
                        className="mb-5"
                      >
                        <LetterHeading
                          letter={section.letter}
                          onOpenSheet={
                            large ? undefined : () => setLettersOpen(true)
                          }
                        />
                        <div
                          className={cn(
                            "mt-2 grid gap-3",
                            effectiveDensity === "compact" &&
                              "@[680px]:grid-cols-2",
                          )}
                        >
                          {section.items.map((identity) => (
                            <CharacterRecord
                              key={identity.id}
                              identity={identity}
                              visible={visibleByIdentity.get(identity.id) ?? []}
                              density={effectiveDensity}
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
                        key={section.letter}
                        aria-label={`Characters starting with ${section.letter}`}
                        className="mb-5"
                      >
                        <LetterHeading
                          letter={section.letter}
                          onOpenSheet={
                            large ? undefined : () => setLettersOpen(true)
                          }
                        />
                        <ul className="mt-2 grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(100px,1fr))] lg:[grid-template-columns:repeat(auto-fill,minmax(132px,1fr))]">
                          {section.items.map((form) => (
                            <li
                              key={form.id}
                              className="[contain-intrinsic-size:auto_160px] [content-visibility:auto]"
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
              <AlphabetRail
                available={letters}
                onJump={(letter) => jumpToLetter(letter, reduced)}
              />
            </div>
          )}
        </section>
      </div>
      <Credits catalog={catalog} />

      <ToastRegion toast={toast} onDismiss={() => setToast(null)} />

      {lettersOpen && (
        <LetterSheet
          available={letters}
          onJump={(letter) => jumpToLetter(letter, reduced)}
          onClose={() => setLettersOpen(false)}
        />
      )}
      {filtersOpen && !extraLarge && (
        <Dialog
          title="Filters"
          placement={medium ? "right" : "bottom"}
          serif
          onClose={() => setFiltersOpen(false)}
        >
          {filterPanel(!large, !large)}
          <div className="mt-6 flex items-center justify-between gap-2">
            <Button
              variant="tertiary"
              onClick={clearFilters}
              disabled={!narrowed}
            >
              Clear all
            </Button>
            <Button variant="primary" onClick={() => setFiltersOpen(false)}>
              Show {visible.length} {visible.length === 1 ? "form" : "forms"}
            </Button>
          </div>
        </Dialog>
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
          mode={replacement === "empty" ? "empty" : "import"}
          recovery={recoveryRequired}
          current={collection}
          incoming={replacement === "empty" ? emptyCollection : replacement}
          catalogIds={formIds}
          onCancel={() => setReplacement(null)}
          onConfirm={() => {
            const result = replace(
              replacement === "empty" ? emptyCollection : replacement,
            );
            setReplacement(null);
            setError(null);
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
      {sharing && (
        <ShareDialog
          collection={collection}
          localCatalog={catalog.scope === "local"}
          onClose={() => setSharing(false)}
          onExport={download}
        />
      )}
    </div>
  );
}
