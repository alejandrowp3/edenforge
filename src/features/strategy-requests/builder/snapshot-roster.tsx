"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { Ban, Check, CircleHelp, Search, X } from "lucide-react";
import { PortraitArt } from "../../../components/codex/portrait";
import { Button } from "../../../components/ui/button";
import { SegmentedControl } from "../../../components/ui/fields";
import { cn } from "../../../lib/cn";
import { styleLabels, type Catalog, type Form } from "../../catalog/schema";
import type { Position } from "../../team-builder/model";
import { positionLabels } from "../../team-builder/picks";
import { availabilityText, formView, type FormView } from "./present";
import { availabilityIn, type SnapshotIndex } from "./snapshot-index";

const step = 60;

type Row = {
  view: FormView;
  shared: boolean;
  awakening: string | null;
  detail: string | null;
  haystack: string;
};

/**
 * The roster, fed only by the requester's disclosed snapshot (indexed once).
 * "Shared" lists exactly what the requester shared as owned, ids this catalog
 * does not know included. "All forms" adds the rest of the catalog, each marked
 * "Not shared as owned" — which never means the requester lacks it.
 */
export function SnapshotRoster({
  index,
  catalog,
  forms,
  slots,
  selected,
  onPick,
}: {
  index: SnapshotIndex;
  catalog: Catalog;
  forms: ReadonlyMap<string, Form>;
  slots: readonly (string | null)[];
  selected: Position;
  onPick: (formId: string) => void;
}) {
  const [scope, setScope] = useState<"shared" | "all">("shared");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(step);
  const [element, setElement] = useState("");
  const deferred = useDeferredValue(search);

  // Built once per snapshot and catalog: one map lookup per row, never a scan.
  const rows = useMemo(() => {
    const row = (formId: string): Row => {
      const view = formView(formId, forms, catalog);
      const text = availabilityText(availabilityIn(index, formId, forms));
      const form = forms.get(formId);
      return {
        view,
        shared: text.shared,
        awakening: text.awakening,
        detail: text.detail,
        haystack:
          `${view.name} ${form?.alias ?? ""} ${form ? `${form.style} ${styleLabels[form.style]}` : formId}`.toLocaleLowerCase(
            "en",
          ),
      };
    };
    const byName = (a: Row, b: Row) =>
      Number(!a.view.known) - Number(!b.view.known) ||
      a.view.name.localeCompare(b.view.name, "en") ||
      a.view.formId.localeCompare(b.view.formId);
    const shared = index.ids.map(row).sort(byName);
    const others = catalog.forms
      .filter((form) => !index.forms.has(form.id))
      .map((form) => row(form.id));
    return { shared, all: [...shared, ...others].sort(byName) };
  }, [index, catalog, forms]);

  const terms = deferred
    .trim()
    .toLocaleLowerCase("en")
    .split(/\s+/)
    .filter(Boolean);
  const elementsHere = useMemo(
    () =>
      [
        ...new Set(
          rows.all.flatMap((row) =>
            row.view.element ? [row.view.element] : [],
          ),
        ),
      ].sort(),
    [rows],
  );
  const list = rows[scope].filter(
    (row) =>
      (!element || row.view.element === element) &&
      terms.every((term) => row.haystack.includes(term)),
  );
  const shown = list.slice(0, limit);
  const at = new Map<string, number>();
  slots.forEach((formId, position) => formId && at.set(formId, position));
  const legend = [
    ["Awakening", index.disclosure.stellar],
    ["Rarity", index.disclosure.rarity],
    ["Points", index.disclosure.points],
  ] as const;

  return (
    <section
      aria-labelledby="roster-heading"
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-3.5 md:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="roster-heading"
          className="font-serif text-[15px] font-semibold text-text"
        >
          Choose characters
        </h2>
        <SegmentedControl
          label="Character scope"
          value={scope}
          onChange={(next) => {
            setScope(next);
            setLimit(step);
          }}
          height={44}
          options={[
            { value: "shared", label: "Shared", count: rows.shared.length },
            { value: "all", label: "All forms" },
          ]}
        />
      </div>
      {/* The whole 44px label is the touch target; the input inside it is 2px shorter for the border. */}
      <label
        data-target-ok
        className="ef-field flex h-11 items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus"
      >
        <Search size={18} aria-hidden="true" className="shrink-0" />
        <input
          type="search"
          aria-label="Search characters"
          placeholder="Search by name, style or alias"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setLimit(step);
          }}
          className="h-full min-w-0 flex-1 border-0 bg-transparent font-sans text-[15px] text-text outline-none placeholder:text-text-3 [&::-webkit-search-cancel-button]:hidden"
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
      {elementsHere.length > 1 && (
        <select
          aria-label="Filter by element"
          value={element}
          onChange={(event) => {
            setElement(event.target.value);
            setLimit(step);
          }}
          className="h-11 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <option value="">All elements</option>
          {elementsHere.map((name) => (
            <option key={name} value={name}>
              {name.charAt(0).toUpperCase() + name.slice(1)}
            </option>
          ))}
        </select>
      )}
      <p className="font-sans text-[13px] text-text-2">
        {scope === "shared"
          ? `Only forms the requester chose to share. Unknown details stay unknown.`
          : "“Not shared as owned” means the requester didn’t share this form as owned. It doesn’t mean they don’t have it."}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <ul
          aria-label="What the requester chose to show"
          className="flex flex-wrap gap-1.5 font-sans"
        >
          {legend.map(([label, shown]) => (
            <li
              key={label}
              className={cn(
                "inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 font-sans text-[12.5px] font-medium",
                shown
                  ? "border-transparent bg-success-tint text-success"
                  : "border-border text-text-2",
              )}
            >
              {shown ? (
                <Check size={13} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <CircleHelp size={13} strokeWidth={1.8} aria-hidden="true" />
              )}
              {label} {shown ? "shown" : "unknown"}
            </li>
          ))}
        </ul>
        <p role="status" className="font-sans text-[13px] text-text-3">
          {list.length} {list.length === 1 ? "form" : "forms"}
          {terms.length || element ? " match" : ""}
        </p>
      </div>
      {list.length === 0 ? (
        <p className="rounded-md border border-dashed border-border-control p-4 text-center font-sans text-[14px] text-text-2">
          {rows.shared.length === 0 && scope === "shared"
            ? "The requester hasn’t shared any characters. Choose All forms to build anyway."
            : "No characters match."}
        </p>
      ) : (
        <ul
          aria-label="Characters"
          className="m-0 grid list-none grid-cols-1 gap-2 p-0 sm:[grid-template-columns:repeat(auto-fill,minmax(min(112px,100%),1fr))]"
        >
          {shown.map((row) => {
            const placed = at.get(row.view.formId);
            const used = placed !== undefined;
            const awakening = row.awakening ? `${row.awakening}.` : "";
            return (
              <li key={row.view.formId} className="flex min-w-0">
                <button
                  type="button"
                  data-form-id={row.view.formId}
                  aria-pressed={used}
                  aria-label={`${row.view.full}. ${row.shared ? `Shared. ${awakening}` : "Not shared as owned."} ${used ? `In your team at ${positionLabels[placed as Position]}. Press to remove.` : `Press to place in ${positionLabels[selected]}.`}`}
                  onClick={() => onPick(row.view.formId)}
                  className={cn(
                    "flex w-full min-w-0 flex-row items-center overflow-hidden rounded-md border-[1.5px] bg-surface text-left text-text transition-[border-color,box-shadow] duration-fast hover:bg-secondary [contain-intrinsic-size:auto_72px] [content-visibility:auto] sm:flex-col sm:items-stretch sm:[contain-intrinsic-size:auto_210px]",
                    used
                      ? "border-selected-border shadow-[0_0_0_0.5px_var(--ef-selected-border)]"
                      : "border-border",
                    !row.shared && "border-dashed",
                  )}
                >
                  <PortraitArt
                    name={row.view.name}
                    element={row.view.element}
                    src={row.view.portrait}
                    initialSize={34}
                    glyphSize={14}
                    frameOpacity={0}
                    dim={!row.shared}
                    className="aspect-auto min-h-[72px] w-[72px] shrink-0 self-stretch rounded-none sm:aspect-square sm:w-full sm:self-auto"
                  />
                  <span
                    aria-hidden="true"
                    className="flex min-w-0 flex-1 flex-col gap-0.5 px-3 py-1.5 font-sans text-[12.5px] sm:px-2 sm:pb-2 [overflow-wrap:anywhere]"
                  >
                    <b className="font-serif text-[14.5px] leading-[1.15]">
                      {row.view.name}
                    </b>
                    <span className="text-text-3">{row.view.detail}</span>
                    {row.shared ? (
                      <>
                        <span className="text-text-2">{row.awakening}</span>
                        <span className="text-text-3">{row.detail}</span>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-text-2">
                        <Ban size={12} strokeWidth={1.8} />
                        Not shared as owned
                      </span>
                    )}
                    {used && (
                      <span className="inline-flex items-center gap-1 font-semibold text-text">
                        <Check size={12} strokeWidth={2.2} />
                        {positionLabels[placed as Position]}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {list.length > shown.length && (
        <Button onClick={() => setLimit((n) => n + step)}>
          Show more · {shown.length} of {list.length}
        </Button>
      )}
    </section>
  );
}
