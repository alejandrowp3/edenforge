"use client";

import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  LayoutGrid,
  List,
  Plus,
  Search,
  SlidersHorizontal,
  X,
  Loader2,
} from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import { StyleBadge } from "../../components/codex/controls";
import {
  AlignmentIcon,
  ElementIcon,
  elementLabels,
  WeaponIcon,
  weaponName,
} from "../../components/icons";
import { Badge } from "../../components/ui/feedback";
import { FilterChip, SegmentedControl } from "../../components/ui/fields";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import {
  elements,
  styleLabels,
  styles,
  weapons,
  type Catalog,
  type Form,
} from "../catalog/schema";
import type { CollectionAvailability } from "./composition";
import {
  frontlinePositions,
  positions,
  reservePositions,
  type Position,
  type Team,
} from "./model";
import { firstEmptySeat, positionLabels, positionNumerals } from "./picks";
import {
  awakeningFor,
  elementOf,
  formLabel,
  isAlter,
  ownershipFor,
  ownershipText,
} from "./present";
import { renditionSource } from "../catalog/portrait";
import {
  firstToPlace,
  searchRoster,
  searchTerms,
  type Group,
} from "./roster-search";
import { awakeningRecordText } from "../collection/awakening";
import { AwakeningStar, OwnershipMark } from "./seats";

const pageSize = 36;
const alignments = ["light", "shadow"] as const;
const noFilters = {
  style: new Set<string>(),
  element: new Set<string>(),
  weapon: new Set<string>(),
  alignment: new Set<string>(),
};
type Filters = Record<keyof typeof noFilters, ReadonlySet<string>>;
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

function accepts(form: Form, filters: Filters) {
  return (
    (!filters.style.size || filters.style.has(form.style)) &&
    (!filters.element.size ||
      form.elements.some((element) => filters.element.has(element))) &&
    (!filters.weapon.size || filters.weapon.has(form.weapon ?? "")) &&
    (!filters.alignment.size || filters.alignment.has(form.lightShadow ?? ""))
  );
}

/** Where the formation stands, above the list. */
function progress(team: Team, position: Position) {
  const row = position < 4 ? frontlinePositions : reservePositions;
  const set = row.filter((seat) => team.slots[seat].assignment).length;
  return `${position < 4 ? "Frontline" : "Reserves"} · ${set} of ${row.length} set`;
}

/** The six positions in small, for the picker sheets that cover the formation. */
function SeatStrip({
  catalog,
  team,
  position,
  onSeat,
}: {
  catalog: Catalog;
  team: Team;
  position: Position | null;
  onSeat: (position: Position) => void;
}) {
  return (
    <ol
      aria-label="Positions"
      className="m-0 grid list-none grid-cols-6 gap-1.5 p-0 [@media(max-height:480px)]:hidden"
    >
      {positions.map((seat) => {
        const { assignment } = team.slots[seat];
        const form = assignment
          ? catalog.forms.find((item) => item.id === assignment.formId)
          : undefined;
        const current = seat === position;
        return (
          <li key={seat} className="min-w-0">
            <button
              type="button"
              aria-current={current ? "step" : undefined}
              aria-label={`${positionLabels[seat]}: ${assignment ? (form ? formLabel(form) : "Unavailable form") : "empty"}`}
              onClick={() => onSeat(seat)}
              className={cn(
                "relative flex h-14 w-full items-center justify-center overflow-hidden rounded-sm border bg-surface text-text-3",
                !assignment && "border-dashed",
                current
                  ? "border-selected-border shadow-[0_0_0_1px_var(--ef-selected-border)]"
                  : "border-border-control",
              )}
            >
              {form ? (
                <PortraitArt
                  name={form.name}
                  element={elementOf(form)}
                  src={renditionSource(form, catalog, "thumbnail")}
                  stage
                  initialSize={18}
                  glyphSize={8}
                  glyphPosition="middle"
                  frameOpacity={0}
                  objectY={26}
                  className="aspect-auto! h-full w-full rounded-none"
                />
              ) : (
                <Plus size={16} aria-hidden="true" className="-mt-3" />
              )}
              <span
                aria-hidden="true"
                className={cn(
                  "absolute inset-x-0 bottom-0 text-center font-serif text-[13px] leading-[18px] text-text",
                  form && "bg-surface/85",
                )}
              >
                {positionNumerals[seat]}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Search, filter and choose an exact form. Results are grouped by verified identity; Alters are separate identities. */
export function RosterContent({
  catalog,
  team,
  position,
  source,
  filling,
  strip = false,
  leading,
  onPick,
  onSeat,
  onIntent,
  onClose,
  saving = false,
  notice,
}: {
  catalog: Catalog;
  team: Team;
  position: Position;
  source: CollectionAvailability;
  /** Filling empty positions one after another. Otherwise the picker replaces one character and closes. */
  filling: boolean;
  /** Show the six positions in small, where the picker covers the formation. */
  strip?: boolean;
  leading?: ReactNode;
  onPick: (form: Form) => void;
  onSeat: (position: Position) => void;
  /** Leave the picker for this position's role. */
  onIntent: () => void;
  onClose: () => void;
  /** A Cloud save is waiting for confirmation. Nothing is shown as saved yet. */
  saving?: boolean;
  /** Recovery controls for an unconfirmed Cloud save, so the modal sheet never hides them. */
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
  const known = source.status === "available";
  const loading = !known && source.loading === true;
  // Opened before the collection is there, whatever the reason, the list stays on every form for this position: it never
  // changes under a finger.
  const [early, setEarly] = useState(!known);
  const scope = scopeChoice ?? (ownedCount > 0 && !early ? "owned" : "all");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"crest" | "list">("crest");
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const deferred = useDeferredValue(search);

  // The picker moved to another position. The search that made the last pick is done; words typed since then (a Cloud
  // save takes a moment) belong to this position and stay.
  const [aimed, setAimed] = useState(position);
  const [spent, setSpent] = useState<string | null>(null);
  if (aimed !== position) {
    setAimed(position);
    setLimit(pageSize);
    if (search === spent) setSearch("");
    setSpent(null);
    // Words that stay were typed over the list as it was.
    setEarly(!known || (early && search !== spent && search.trim() !== ""));
  }
  // Typing can start at once with a keyboard. On a touch screen that would raise the on-screen keyboard over the list,
  // so the title takes focus there instead.
  useEffect(() => {
    root.current?.scrollTo({ top: 0 });
    list.current?.scrollTo({ top: 0 });
    const touch = window.matchMedia("(pointer: coarse)").matches;
    (touch ? title : input).current?.focus({ preventScroll: true });
  }, [position]);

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

  const terms = searchTerms(deferred);
  const find = (query: string, all = scope === "all") =>
    searchRoster(
      groups,
      searchTerms(query),
      (form) =>
        (all || ownershipFor(source, form) === "owned") &&
        accepts(form, filters),
    );
  const visible = useMemo(
    () => find(deferred),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- find reads only the values listed here
    [groups, scope, source, filters, deferred],
  );
  const formCount = visible.reduce((sum, group) => sum + group.forms.length, 0);
  const shown = visible.slice(0, limit);
  const restart = () => setLimit(pageSize);
  const toggle = (kind: keyof Filters, value: string) => {
    const next = new Set(filters[kind]);
    if (!next.delete(value)) next.add(value);
    setFilters({ ...filters, [kind]: next });
    restart();
  };
  const filterCount = Object.values(filters).reduce(
    (sum, set) => sum + set.size,
    0,
  );
  const first = terms.length
    ? firstToPlace(visible, terms, party, position)
    : undefined;
  const elsewhere =
    visible.length === 0 && scope === "owned"
      ? find(deferred, true).reduce((sum, group) => sum + group.forms.length, 0)
      : 0;

  function choose(form: Form) {
    if (saving) return;
    setSpent(search);
    // Until a Cloud save is confirmed the search stays; the next words replace it instead of joining it.
    if (document.activeElement === input.current) input.current?.select();
    // On a short screen the open filters fill the picker. They stay applied, and make room for the next choice.
    if (window.matchMedia("(max-height: 760px)").matches) setFiltersOpen(false);
    onPick(form);
  }

  function searchFor(query: string) {
    setSearch(query);
    setFilters(noFilters);
    setScope("all");
    restart();
    input.current?.focus();
  }

  /** Typing anywhere in the picker continues in the search, whatever has focus. */
  function typeAhead(event: KeyboardEvent) {
    if (
      event.key.length === 1 &&
      event.key !== " " &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !(event.target instanceof HTMLInputElement)
    ) {
      if (event.key === "/") event.preventDefault();
      input.current?.focus();
    }
  }

  /** What a form's button says and does, as a tile or as a row of the list. */
  function choice(form: Form) {
    const ownership = ownershipFor(source, form);
    const awakening = awakeningFor(source, form);
    const exact = party.byForm.get(form.id);
    const other =
      exact === undefined ? party.byIdentity.get(form.identityId) : undefined;
    const note =
      exact !== undefined
        ? `In party · ${positionLabels[exact]}`
        : other !== undefined
          ? `Other style in ${positionLabels[other]}`
          : null;
    return {
      ownership,
      awakening,
      exact,
      other,
      note,
      button: {
        type: "button" as const,
        "data-form-id": form.id,
        "aria-disabled": saving || undefined,
        "aria-label": `Place ${formLabel(form)} in ${positionLabels[position]}. ${ownershipText[ownership].label}.${awakening === "none" ? "" : ` ${awakeningRecordText[awakening].label}.`}${note ? ` ${note}.` : ""}`,
      },
    };
  }

  /** One form, one press: portrait, element, style, name and weapon, three to a row. */
  function tile(form: Form) {
    const { ownership, awakening, exact, other, button } = choice(form);
    return (
      <li key={form.id} className="min-w-0 [content-visibility:auto]">
        <button
          {...button}
          onClick={() => choose(form)}
          className={cn(
            "flex size-full min-w-0 flex-col overflow-hidden border text-left font-serif transition-colors duration-fast hover:bg-secondary",
            exact !== undefined
              ? "border-owned"
              : form === first
                ? "border-selected-border shadow-[0_0_0_1px_var(--ef-selected-border)]"
                : "border-border",
            saving && "cursor-progress opacity-60",
          )}
        >
          <span className="relative block w-full">
            <PortraitArt
              name={form.name}
              element={elementOf(form)}
              src={renditionSource(form, catalog, "card")}
              stage
              initialSize={26}
              glyphSize={0}
              frameOpacity={0}
              className="aspect-[4/3] rounded-none"
              objectY={30}
            />
            <span
              aria-hidden="true"
              className="absolute bottom-1 left-1 flex gap-0.5 rounded-full bg-plate p-1"
            >
              {form.elements.map((element) => (
                <ElementIcon key={element} element={element} size={13} />
              ))}
            </span>
            {form.style !== "NS" && (
              <StyleBadge
                style={form.style}
                label={styleLabels[form.style]}
                className="absolute bottom-1 right-1"
              />
            )}
            <AwakeningStar
              awakening={awakening}
              className="absolute right-1 top-1"
            />
          </span>
          {/* Narrower at the sides on the smallest phones, so "Not recorded" takes one line, like "Loading…". */}
          <span className="flex w-full min-w-0 flex-1 flex-col gap-0.5 p-2 pt-1.5 max-[343px]:px-1 font-sans text-[12.5px] leading-tight text-text-2">
            <span className="font-serif text-[15px] leading-[1.15] text-text [overflow-wrap:anywhere]">
              {form.name}
            </span>
            {form.alias && isAlter(form) && (
              <span className="font-medium text-gold-ink [overflow-wrap:anywhere]">
                {form.alias}
              </span>
            )}
            {form.weapon && <span>{weaponName(form.weapon)}</span>}
            {/* "Owned" already says it for every tile. In "All forms" the line is always there, so no tile grows when the
                collection arrives. */}
            {scope === "all" && <OwnershipMark ownership={ownership} />}
            {(exact ?? other) !== undefined && (
              <span className="font-medium text-owned-ink">
                {exact !== undefined
                  ? `In ${positionNumerals[exact]}`
                  : `Other style in ${positionNumerals[other!]}`}
              </span>
            )}
            {form === first && (
              <span
                aria-hidden="true"
                className="font-medium [@media(pointer:coarse)]:hidden"
              >
                Press Enter
              </span>
            )}
          </span>
        </button>
      </li>
    );
  }

  function lane(form: Form) {
    const { ownership, awakening, exact, note, button } = choice(form);
    return (
      <button
        key={form.id}
        {...button}
        onClick={() => choose(form)}
        className={cn(
          "flex min-h-11 w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-sm border bg-surface px-2 py-1.5 text-left font-serif transition-colors duration-fast hover:bg-secondary",
          exact !== undefined
            ? "border-owned bg-owned-tint"
            : form === first
              ? "border-selected-border"
              : "ef-field border-border-control",
          saving && "cursor-progress opacity-60",
        )}
      >
        <StyleBadge style={form.style} label={styleLabels[form.style]} />
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          {form.elements.map((element) => (
            <ElementIcon key={element} element={element} size={13} />
          ))}
        </span>
        <OwnershipMark ownership={ownership} />
        <AwakeningStar awakening={awakening} />
        {form === first && (
          <span
            aria-hidden="true"
            className="w-full font-sans text-[12px] font-medium text-text-2 [@media(pointer:coarse)]:hidden"
          >
            Press Enter
          </span>
        )}
        {note && (
          <span className="w-full font-sans text-[12px] font-medium text-owned-ink">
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

  const { assignment, intent } = team.slots[position];
  const occupant = assignment
    ? catalog.forms.find((form) => form.id === assignment.formId)
    : undefined;
  const frontlineSet = frontlinePositions.every(
    (seat) => team.slots[seat].assignment,
  );

  return (
    <div
      ref={root}
      // A short screen has no room for a fixed header over the list, so everything scrolls together there.
      className={cn(
        "ef-picker @container flex min-h-0 flex-1 flex-col [@media(max-height:480px)]:block [@media(max-height:480px)]:overflow-y-auto",
        filtersOpen &&
          "[@media(max-height:760px)]:block [@media(max-height:760px)]:overflow-y-auto",
      )}
      onKeyDown={typeAhead}
    >
      <div className="flex flex-col gap-3 border-b border-border px-4 pb-3 pt-4 [@media(max-height:480px)]:gap-2 [@media(max-height:480px)]:py-2">
        {notice}
        <div className="flex items-start gap-2">
          {!filling && leading}
          <div className="min-w-0 flex-1">
            <p className="font-sans text-[13px] font-medium text-gold-ink [overflow-wrap:anywhere]">
              {filling
                ? progress(team, position)
                : `Replacing ${occupant ? formLabel(occupant) : "an unavailable form"}`}
            </p>
            <h2
              ref={title}
              id="roster-title"
              tabIndex={-1}
              className="font-serif text-[24px] max-[380px]:text-[21px] leading-[1.15] outline-none"
            >
              Choose for position {positionNumerals[position]}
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
            {filling && (intent || party.byForm.size > 0) && (
              <button
                type="button"
                onClick={onIntent}
                className="-mx-1 -mb-1.5 min-h-8 rounded-sm px-1 text-left font-serif text-[13px] text-text-2 underline decoration-border-control underline-offset-4 hover:text-text [overflow-wrap:anywhere]"
              >
                {intent
                  ? `Role: ${intent}. Change`
                  : "Set a role for this position"}
              </button>
            )}
            {!filling && intent && (
              <p className="font-sans text-[13px] text-text-2 [overflow-wrap:anywhere]">
                Role: {intent}
              </p>
            )}
          </div>
          {filling ? (
            <Button variant="tertiary" className="-mr-2 px-3" onClick={onClose}>
              {frontlineSet ? "Done" : "Finish later"}
            </Button>
          ) : (
            <button
              type="button"
              aria-label="Close roster"
              onClick={onClose}
              className="grid size-11 shrink-0 place-items-center rounded-md text-text-2 hover:bg-secondary"
            >
              <X size={20} aria-hidden="true" />
            </button>
          )}
        </div>
        {strip && filling && (
          <SeatStrip
            catalog={catalog}
            team={team}
            position={position}
            onSeat={onSeat}
          />
        )}
        <label className="ef-field flex h-11 items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
          <Search size={18} aria-hidden="true" className="shrink-0" />
          <input
            ref={input}
            id="roster-search"
            type="search"
            aria-label="Search by name, element, weapon or style"
            placeholder="Name, element or weapon"
            value={search}
            aria-keyshortcuts="/"
            onChange={(event) => {
              setSearch(event.target.value);
              restart();
            }}
            onKeyDown={(event) => {
              // Enter and Escape belong to the input method while it is composing a word (229 is how Safari says so).
              if (event.nativeEvent.isComposing || event.keyCode === 229)
                return;
              if (event.key === "Escape") {
                // One step at a time: Escape empties the search, then closes the picker.
                event.preventDefault();
                if (search) {
                  setSearch("");
                  restart();
                } else onClose();
              }
              if (event.key !== "Enter") return;
              event.preventDefault();
              // Only a search picks with Enter, and always from what is typed now, not from a list still catching up.
              if (!search.trim() || event.repeat) return;
              const match = firstToPlace(
                find(search),
                searchTerms(search),
                party,
                position,
              );
              if (match) choose(match);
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
        {/* With large text the filters take a line of their own rather than cover the counts. */}
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Ownership scope"
            value={scope}
            onChange={(next) => {
              setScope(next);
              restart();
            }}
            options={[
              {
                value: "owned",
                label: "Owned",
                count: known ? ownedCount : "–",
              },
              { value: "all", label: "All forms", count: catalog.forms.length },
            ]}
            className="grow-[99]"
          />
          <Button
            aria-expanded={filtersOpen}
            aria-controls="roster-filters"
            onClick={() => setFiltersOpen((open) => !open)}
            className="grow max-[429px]:px-3"
            icon={
              <SlidersHorizontal
                size={16}
                aria-hidden="true"
                className="min-[351px]:max-[388px]:hidden"
              />
            }
          >
            <span className="max-[350px]:sr-only">Filters</span>
            {filterCount > 0 && (
              <span className="font-sans tabular-nums">{filterCount}</span>
            )}
          </Button>
        </div>
        {filtersOpen && (
          <div
            id="roster-filters"
            className="-mx-1 flex max-h-[38dvh] flex-col gap-2.5 overflow-y-auto px-1 py-0.5 [@media(max-height:760px)]:max-h-none"
          >
            <FilterGroup label="Element">
              {elements.map((element) => (
                <FilterChip
                  key={element}
                  pressed={filters.element.has(element)}
                  onClick={() => toggle("element", element)}
                  icon={<ElementIcon element={element} size={14} />}
                >
                  {elementLabels[element] ?? element}
                </FilterChip>
              ))}
            </FilterGroup>
            <FilterGroup label="Weapon">
              {weapons.map((weapon) => (
                <FilterChip
                  key={weapon}
                  pressed={filters.weapon.has(weapon)}
                  onClick={() => toggle("weapon", weapon)}
                  icon={<WeaponIcon weapon={weapon} size={14} />}
                >
                  {weaponName(weapon)}
                </FilterChip>
              ))}
            </FilterGroup>
            <FilterGroup label="Light or Shadow">
              {alignments.map((alignment) => (
                <FilterChip
                  key={alignment}
                  pressed={filters.alignment.has(alignment)}
                  onClick={() => toggle("alignment", alignment)}
                  icon={<AlignmentIcon alignment={alignment} size={14} />}
                >
                  {alignment === "light" ? "Light" : "Shadow"}
                </FilterChip>
              ))}
            </FilterGroup>
            <FilterGroup label="Style">
              {styles.map((style) => (
                <FilterChip
                  key={style}
                  check
                  pressed={filters.style.has(style)}
                  onClick={() => toggle("style", style)}
                >
                  {styleLabels[style]}
                </FilterChip>
              ))}
            </FilterGroup>
            {filterCount > 0 && (
              <Button
                variant="tertiary"
                className="self-start"
                onClick={() => {
                  setFilters(noFilters);
                  restart();
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </div>
      <div
        ref={list}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-3 [@media(max-height:480px)]:overflow-visible [@media(max-height:480px)]:pt-1",
          filtersOpen && "[@media(max-height:760px)]:overflow-visible",
        )}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <p
            role="status"
            className="min-w-0 font-sans text-[13px] text-text-2"
          >
            {visible.length} character{visible.length === 1 ? "" : "s"} ·{" "}
            {formCount} form{formCount === 1 ? "" : "s"}.
            {formCount > 0 &&
              (terms.length && !first
                ? " Already in the party: choose a form to move it here."
                : view === "list" && " Choose the exact form.")}
            {loading ? " Loading ownership…" : !known && " Ownership unknown."}
          </p>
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
        </div>
        {visible.length === 0 ? (
          <div className="rounded-md border border-dashed border-border-control p-5 text-center font-sans text-[14px] text-text-2">
            <p className="font-serif text-[19px] text-text [overflow-wrap:anywhere]">
              {!known && scope === "owned"
                ? loading
                  ? "Your collection is still loading."
                  : "The forms you own are not known here."
                : deferred.trim()
                  ? `Nothing matches “${deferred.trim()}”${filterCount || scope === "owned" ? (scope === "owned" && !filterCount ? " in the forms you own" : " with these filters") : ""}.`
                  : "Nothing matches these filters."}
            </p>
            <p className="mt-1.5">
              Search by name, element, weapon, style, Light or Shadow. The
              catalog does not list roles such as healer or tank yet.
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {elsewhere > 0 && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setScope("all");
                    restart();
                  }}
                >
                  {known
                    ? `Show ${elsewhere} you don’t own`
                    : `Show ${elsewhere} in all forms`}
                </Button>
              )}
              <Button onClick={() => searchFor("")}>Show everyone</Button>
            </div>
            <p className="mt-3 flex flex-wrap items-center justify-center gap-x-1 gap-y-0">
              Try
              {["Fire", "Katana", "Shadow"].map((word) => (
                <Button
                  key={word}
                  variant="tertiary"
                  className="px-2.5"
                  onClick={() => searchFor(word)}
                >
                  {word}
                </Button>
              ))}
            </p>
          </div>
        ) : view === "crest" ? (
          <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 @[300px]:grid-cols-3">
            {shown.flatMap((group) => group.forms.map(tile))}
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

function FilterGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={label}>
      <p
        aria-hidden="true"
        className="mb-1 font-serif text-[13px] font-semibold text-text-2"
      >
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

/** A row is full. The team already counts, so the next step is offered, never required. */
export function RosterComplete({
  catalog,
  team,
  strip = false,
  onSeat,
  onSidekicks,
  onClose,
  notice,
}: {
  catalog: Catalog;
  team: Team;
  strip?: boolean;
  onSeat: (position: Position) => void;
  onSidekicks: () => void;
  onClose: () => void;
  /** Recovery controls for an unconfirmed Cloud save, as in the list. */
  notice?: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  const next = firstEmptySeat(team);
  const frontline = next === null || next > 3;
  const reserves = reservePositions.every(
    (seat) => team.slots[seat].assignment,
  );
  const sidekicks = !team.sidekicks.main || !team.sidekicks.sub;
  return (
    <div className="ef-picker flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex flex-col gap-4 px-4 pb-5 pt-5">
        {notice}
        <div>
          <h2
            ref={title}
            id="roster-title"
            tabIndex={-1}
            className="font-serif text-[26px] leading-[1.15] outline-none"
          >
            {next === null
              ? "All six travellers set"
              : frontline
                ? "Frontline complete"
                : reserves
                  ? "Reserves complete"
                  : "The frontline has room"}
          </h2>
          <p className="mt-1 font-sans text-[15px] text-text-2">
            {next === null
              ? "Choose anyone to change their style, role or equipment."
              : frontline
                ? "It is ready to use. Reserves and Sidekicks are optional."
                : "The frontline still has empty positions."}
          </p>
        </div>
        {strip && (
          <SeatStrip
            catalog={catalog}
            team={team}
            position={null}
            onSeat={onSeat}
          />
        )}
        <div className="flex flex-wrap gap-2">
          {next !== null ? (
            <Button variant="primary" onClick={() => onSeat(next)}>
              {frontline
                ? "Add reserves"
                : `Fill position ${positionNumerals[next]}`}
            </Button>
          ) : (
            sidekicks && (
              <Button variant="primary" onClick={onSidekicks}>
                Choose Sidekicks
              </Button>
            )
          )}
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </div>
  );
}

/** What sits beside the formation from 1280px: the picker, or the selected character or Sidekick. */
// The negative margin lets it reach into the empty space under the formation, beside the page's footer. Otherwise it
// would not fit at the end of the page, which would have to scroll and move what was just pressed.
export const dockClass =
  "sticky top-3 -mb-16 min-w-0 scroll-my-3 self-start rounded-lg border border-border bg-surface min-[84rem]:-mb-[116px]";

/** The picker in the dock, only while positions are being filled. */
export function RosterDock({
  listing,
  children,
}: {
  /** A list keeps one height, so it neither shrinks with a search nor grows while its portraits are laid out. */
  listing: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  // The team's header can leave most of the list below the screen: opening the picker brings all of it into view, once.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <aside
      ref={ref}
      aria-label="Roster"
      className={cn(
        dockClass,
        "flex flex-col overflow-hidden",
        // The screen without the 72px masthead and a 12px margin on each side.
        listing && "h-[calc(100dvh-96px)] min-h-[420px]",
      )}
    >
      {children}
    </aside>
  );
}

/** Tablet drawer (640–1279px) and full-screen mobile picker (below 640px), both native modal dialogs. */
export function RosterModal({
  variant,
  footer,
  onClose,
  children,
}: {
  variant: "drawer" | "full";
  /** The outcome of the last edit and its Undo. The page's own notice is covered while the sheet is open. */
  footer: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Opened before the content's own effects run: showModal() moves focus to the first control, and the picker then
  // puts it where the player starts.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label="Roster"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "fixed inset-0 m-0 max-h-none max-w-none overflow-hidden border-0 bg-surface p-0 text-text shadow-ef-3 backdrop:bg-overlay",
        variant === "drawer"
          ? "left-auto h-dvh w-[min(480px,100%)] border-l border-border"
          : "h-dvh w-screen",
      )}
    >
      <div className="flex h-full min-h-0 flex-col pt-[var(--ef-safe-top)]">
        {children}
        <div
          role="status"
          // Always present, so the first message is announced too.
          className={
            footer
              ? "flex-none border-t border-border bg-surface px-3 pb-[calc(0.5rem+var(--ef-safe-bottom))] pt-2 [@media(max-height:480px)]:border-0 [@media(max-height:480px)]:p-0 [@media(max-height:480px)]:pb-[var(--ef-safe-bottom)]"
              : "sr-only"
          }
        >
          {footer}
        </div>
      </div>
    </dialog>
  );
}

/** Leaves the full-screen picker. The drawer has its own close button and backdrop. */
export function RosterBack({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      aria-label="Back to the team"
      onClick={onClose}
      className="-ml-2 grid size-11 shrink-0 place-items-center rounded-md text-text-2 hover:bg-secondary"
    >
      <ArrowLeft size={20} aria-hidden="true" />
    </button>
  );
}
