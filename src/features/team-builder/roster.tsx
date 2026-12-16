"use client";

import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  LayoutGrid,
  List,
  Search,
  SlidersHorizontal,
  X,
  Loader2,
} from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import { StyleBadge } from "../../components/codex/controls";
import { ElementIcon, elementLabels } from "../../components/icons";
import { Badge } from "../../components/ui/feedback";
import { FilterChip, SegmentedControl } from "../../components/ui/fields";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import {
  elements,
  styleLabels,
  styles,
  type Catalog,
  type Form,
} from "../catalog/schema";
import type { CollectionAvailability } from "./composition";
import type { Position, Team } from "./model";
import { positionLabels, positionNumerals } from "./picks";
import {
  elementOf,
  formLabel,
  isAlter,
  ownershipFor,
  ownershipText,
} from "./present";
import { renditionSource } from "../catalog/portrait";
import { OwnershipMark } from "./seats";

type Group = { id: string; forms: Form[]; head: Form };
const pageSize = 36;
const styleRank = Object.fromEntries(
  styles.map((style, index) => [style, index]),
);

function groupByIdentity(forms: readonly Form[]): Group[] {
  const groups = new Map<string, Form[]>();
  for (const form of forms) {
    const list = groups.get(form.identityId);
    if (list) list.push(form);
    else groups.set(form.identityId, [form]);
  }
  return [...groups]
    .map(([id, list]) => {
      list.sort((a, b) => styleRank[a.style] - styleRank[b.style]);
      return { id, forms: list, head: list[0] };
    })
    .sort(
      (a, b) =>
        a.head.name.localeCompare(b.head.name, "en") ||
        Number(isAlter(a.head)) - Number(isAlter(b.head)) ||
        a.id.localeCompare(b.id),
    );
}

function matches(form: Form, terms: string[]) {
  if (!terms.length) return true;
  const haystack =
    `${form.name} ${form.alias ?? ""} ${form.style} ${styleLabels[form.style]} ${form.identityId}`.toLocaleLowerCase(
      "en",
    );
  return terms.every((term) => haystack.includes(term));
}

/** Search, filter and choose an exact form. Results are grouped by verified identity; Alters are separate identities. */
function RosterContent({
  catalog,
  team,
  position,
  source,
  heading,
  leading,
  onPick,
  onClose,
  saving = false,
  notice,
}: {
  catalog: Catalog;
  team: Team;
  position: Position;
  source: CollectionAvailability;
  heading: string;
  leading?: ReactNode;
  onPick: (form: Form) => void;
  onClose: () => void;
  saving?: boolean;
  notice?: ReactNode;
}) {
  const groups = useMemo(() => groupByIdentity(catalog.forms), [catalog]);
  const ownedCount = useMemo(
    () =>
      catalog.forms.filter((form) => ownershipFor(source, form) === "owned")
        .length,
    [catalog, source],
  );
  const [scopeChoice, setScope] = useState<"owned" | "all" | null>(null);
  const scope = scopeChoice ?? (ownedCount > 0 ? "owned" : "all");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"crest" | "list">("crest");
  const [styleFilter, setStyleFilter] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [elementFilter, setElementFilter] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const input = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(search);
  useEffect(() => input.current?.focus({ preventScroll: true }), []);

  const party = useMemo(() => {
    const byForm = new Map<string, Position>();
    const byIdentity = new Map<string, Position>();
    team.slots.forEach((slot, index) => {
      if (!slot.assignment) return;
      byForm.set(slot.assignment.formId, index as Position);
      const form = catalog.forms.find((f) => f.id === slot.assignment!.formId);
      if (form) byIdentity.set(form.identityId, index as Position);
    });
    return { byForm, byIdentity };
  }, [team, catalog]);

  const terms = deferred
    .trim()
    .toLocaleLowerCase("en")
    .split(/\s+/)
    .filter(Boolean);
  const visible = useMemo(() => {
    const result: Group[] = [];
    for (const group of groups) {
      const forms = group.forms.filter(
        (form) =>
          (scope === "all" || ownershipFor(source, form) === "owned") &&
          (!styleFilter.size || styleFilter.has(form.style)) &&
          (!elementFilter.size ||
            form.elements.some((element) => elementFilter.has(element))) &&
          matches(form, terms),
      );
      if (forms.length) result.push({ ...group, forms });
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- terms is derived from deferred
  }, [groups, scope, source, styleFilter, elementFilter, deferred]);
  const formCount = visible.reduce((sum, group) => sum + group.forms.length, 0);
  const shown = visible.slice(0, limit);
  const restart = () => setLimit(pageSize);
  const toggle = (
    set: ReadonlySet<string>,
    update: (next: ReadonlySet<string>) => void,
    value: string,
  ) => {
    const next = new Set(set);
    if (!next.delete(value)) next.add(value);
    update(next);
    restart();
  };
  const filterCount = styleFilter.size + elementFilter.size;

  function lane(form: Form) {
    const ownership = ownershipFor(source, form);
    const exact = party.byForm.get(form.id);
    const other =
      exact === undefined ? party.byIdentity.get(form.identityId) : undefined;
    const note =
      exact !== undefined
        ? `In party · ${positionLabels[exact]}`
        : other !== undefined
          ? `Other style in ${positionLabels[other]}`
          : null;
    return (
      <button
        key={form.id}
        type="button"
        data-form-id={form.id}
        onClick={() => onPick(form)}
        aria-label={`Place ${formLabel(form)} in ${positionLabels[position]}. ${ownershipText[ownership].label}.${note ? ` ${note}.` : ""}`}
        className={cn(
          "flex min-h-11 w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-sm border bg-surface px-2 py-1.5 text-left font-sans transition-colors duration-fast hover:bg-secondary",
          exact !== undefined
            ? "border-owned bg-owned-tint"
            : "border-border-control",
        )}
      >
        <StyleBadge style={form.style} label={styleLabels[form.style]} />
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          {form.elements.map((element) => (
            <ElementIcon key={element} element={element} size={13} />
          ))}
        </span>
        <OwnershipMark ownership={ownership} />
        {note && (
          <span className="w-full text-[12px] font-medium text-owned-ink">
            {note}
          </span>
        )}
      </button>
    );
  }

  function name(group: Group) {
    return (
      <>
        <span className="font-serif text-[16px] leading-[1.15] [overflow-wrap:anywhere]">
          {group.head.name}
        </span>
        {group.head.alias && isAlter(group.head) && (
          <span className="block font-sans text-[12.5px] font-medium text-gold-ink [overflow-wrap:anywhere]">
            {group.head.alias}
          </span>
        )}
      </>
    );
  }

  return (
    <div className="ef-picker @container flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-3 border-b border-border px-4 pb-3 pt-4">
        {notice}
        <div className="flex items-start gap-2">
          {leading}
          <div className="min-w-0 flex-1">
            <p className="font-sans text-[11.5px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
              Choose for
            </p>
            <h2 className="font-serif text-[24px] leading-[1.15]">
              <span className="sr-only">{heading}: </span>
              Position {positionNumerals[position]}
            </h2>
            <p
              role="status"
              className="flex items-center gap-2 font-sans text-[13px] text-text-2 empty:hidden"
            >
              {saving && (
                <>
                  <Loader2
                    aria-hidden="true"
                    size={14}
                    className="animate-spin motion-reduce:animate-none"
                  />
                  Saving to Cloud… Waiting for confirmation.
                </>
              )}
            </p>
            {team.slots[position].intent && (
              <p className="font-sans text-[13px] text-text-2 [overflow-wrap:anywhere]">
                Position intent: {team.slots[position].intent}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close roster"
            onClick={onClose}
            className="grid size-11 shrink-0 place-items-center rounded-md text-text-2 hover:bg-secondary"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <label className="flex h-11 items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
          <Search size={18} aria-hidden="true" className="shrink-0" />
          <input
            ref={input}
            id="roster-search"
            type="search"
            aria-label="Search by name, style or alias"
            placeholder="Name, style or alias"
            value={search}
            aria-keyshortcuts="/"
            onChange={(event) => {
              setSearch(event.target.value);
              restart();
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              const first = visible[0]?.forms[0];
              if (first) onPick(first);
            }}
            className="h-full min-w-0 flex-1 border-0 bg-transparent font-sans text-[15px] text-text outline-none placeholder:text-text-3 [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearch("");
                input.current?.focus();
              }}
              className="grid size-9 shrink-0 place-items-center rounded-sm text-text-2 hover:bg-secondary"
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Ownership scope"
            value={scope}
            onChange={(next) => {
              setScope(next);
              restart();
            }}
            options={[
              { value: "owned", label: "Owned", count: ownedCount },
              { value: "all", label: "All forms", count: catalog.forms.length },
            ]}
            className="min-w-[200px] flex-1"
          />
          <SegmentedControl
            label="Roster view"
            variant="view"
            value={view}
            onChange={setView}
            options={[
              {
                value: "crest",
                label: "Crest tiles",
                hideLabel: true,
                icon: <LayoutGrid size={17} aria-hidden="true" />,
              },
              {
                value: "list",
                label: "List",
                hideLabel: true,
                icon: <List size={17} aria-hidden="true" />,
              },
            ]}
          />
          <Button
            aria-expanded={filtersOpen}
            aria-controls="roster-filters"
            onClick={() => setFiltersOpen((open) => !open)}
            icon={<SlidersHorizontal size={16} aria-hidden="true" />}
          >
            Filters{filterCount ? ` · ${filterCount}` : ""}
          </Button>
        </div>
        {filtersOpen && (
          <div id="roster-filters" className="flex flex-col gap-2.5">
            <div
              role="group"
              aria-label="Style"
              className="flex flex-wrap gap-1.5"
            >
              {styles.map((style) => (
                <FilterChip
                  key={style}
                  check
                  pressed={styleFilter.has(style)}
                  onClick={() => toggle(styleFilter, setStyleFilter, style)}
                >
                  {styleLabels[style]}
                </FilterChip>
              ))}
            </div>
            <div
              role="group"
              aria-label="Element"
              className="flex flex-wrap gap-1.5"
            >
              {elements.map((element) => (
                <FilterChip
                  key={element}
                  pressed={elementFilter.has(element)}
                  onClick={() =>
                    toggle(elementFilter, setElementFilter, element)
                  }
                  icon={<ElementIcon element={element} size={14} />}
                >
                  {elementLabels[element] ?? element}
                </FilterChip>
              ))}
            </div>
            {filterCount > 0 && (
              <Button
                variant="tertiary"
                className="self-start"
                onClick={() => {
                  setStyleFilter(new Set());
                  setElementFilter(new Set());
                  restart();
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-3">
        <p role="status" className="mb-3 font-sans text-[13px] text-text-2">
          {visible.length} character{visible.length === 1 ? "" : "s"} ·{" "}
          {formCount} form{formCount === 1 ? "" : "s"}. Choose the exact form.
          {source.status === "unavailable" &&
            " Ownership is unknown because the collection is unavailable here."}
        </p>
        {visible.length === 0 ? (
          <div className="rounded-md border border-dashed border-border-control p-5 text-center font-sans text-[14px] text-text-2">
            <p>No forms match.</p>
            {scope === "owned" && (
              <Button className="mt-3" onClick={() => setScope("all")}>
                Show all forms
              </Button>
            )}
          </div>
        ) : view === "crest" ? (
          <ul className="m-0 grid list-none gap-2.5 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr))]">
            {shown.map((group) => (
              <li
                key={group.id}
                className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-raised [content-visibility:auto]"
              >
                <span className="relative block">
                  <PortraitArt
                    name={group.head.name}
                    element={elementOf(group.head)}
                    src={renditionSource(group.head, catalog, "card")}
                    stage
                    initialSize={30}
                    glyphSize={13}
                    frameOpacity={0}
                    className="aspect-[16/10] rounded-none"
                    objectY={30}
                  />
                  {isAlter(group.head) && (
                    <Badge tone="solid" className="absolute right-1.5 top-1.5">
                      ALTER
                    </Badge>
                  )}
                </span>
                <div className="flex flex-1 flex-col gap-1.5 p-2">
                  <div>{name(group)}</div>
                  <div className="flex flex-col gap-1">
                    {group.forms.map(lane)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {shown.map((group) => (
              <li
                key={group.id}
                className="flex min-w-0 items-start gap-3 rounded-md border border-border bg-raised p-2 [content-visibility:auto]"
              >
                <span className="block w-10 shrink-0">
                  <PortraitArt
                    name={group.head.name}
                    element={elementOf(group.head)}
                    src={renditionSource(group.head, catalog, "thumbnail")}
                    stage
                    initialSize={20}
                    glyphSize={9}
                    glyphPosition="middle"
                    frameOpacity={0}
                    objectY={30}
                  />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    {name(group)}
                    {isAlter(group.head) && <Badge tone="solid">ALTER</Badge>}
                  </div>
                  <div className="grid gap-1 [grid-template-columns:repeat(auto-fill,minmax(min(190px,100%),1fr))]">
                    {group.forms.map(lane)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {visible.length > shown.length && (
          <Button
            className="mt-3 w-full"
            onClick={() => setLimit(limit + pageSize)}
          >
            Show {Math.min(pageSize, visible.length - shown.length)} more of{" "}
            {visible.length - shown.length}
          </Button>
        )}
      </div>
    </div>
  );
}

export type RosterProps = {
  catalog: Catalog;
  team: Team;
  position: Position;
  source: CollectionAvailability;
  onPick: (form: Form) => void;
  onClose: () => void;
  /** A Cloud save is waiting for confirmation. Nothing is shown as saved yet. */
  saving?: boolean;
  /** Recovery controls for an unconfirmed Cloud save, so the modal sheet never hides them. */
  notice?: ReactNode;
};

/** Desktop roster dock: beside the formation from 1280px, only while a position is being filled. */
export function RosterDock(props: RosterProps) {
  return (
    <aside
      aria-label="Roster"
      className="sticky top-3 flex max-h-[calc(100dvh-24px)] min-h-[420px] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface"
    >
      <RosterContent {...props} heading="Choose a traveller" />
    </aside>
  );
}

/** Tablet drawer (640–1279px) and full-screen mobile picker (below 640px), both native modal dialogs. */
export function RosterModal({
  variant,
  ...props
}: RosterProps & { variant: "drawer" | "full" }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label="Roster"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
      className={cn(
        "fixed inset-0 m-0 max-h-none max-w-none overflow-hidden border-0 bg-surface p-0 text-text shadow-ef-3 backdrop:bg-overlay",
        variant === "drawer"
          ? "left-auto h-dvh w-[min(480px,100%)] border-l border-border"
          : "h-dvh w-screen",
      )}
    >
      <div className="flex h-full min-h-0 flex-col pt-[var(--ef-safe-top)]">
        <RosterContent
          {...props}
          heading="Choose a traveller"
          leading={
            variant === "full" ? (
              <button
                type="button"
                aria-label="Back to the team"
                onClick={props.onClose}
                className="-ml-2 grid size-11 shrink-0 place-items-center rounded-md text-text-2 hover:bg-secondary"
              >
                <ArrowLeft size={20} aria-hidden="true" />
              </button>
            ) : null
          }
        />
      </div>
    </dialog>
  );
}
