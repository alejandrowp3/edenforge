"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowLeft, Plus, X } from "lucide-react";
import { FilterChip } from "../../components/ui/fields";
import { cn } from "../../lib/cn";
import type { EquipmentCatalog } from "../catalog/equipment";
import {
  buildEntries,
  typedLines,
  type EquipmentReference,
  type OreReference,
} from "./build";
import type { BuildBoardProps, Group } from "./build-slots";
import { useSettled } from "./double-click";
import {
  badgeKinds,
  byKind,
  describe,
  domainOf,
  equippableBy,
  grastaKinds,
  oresFirst,
  regularGrastas,
  searchSections,
  slotLocked,
  specialGrastas,
  strongestFirst,
  type Entry,
  type PickDomain,
} from "./equipment-entries";
import { BadgeMark, GrastaMark, OreMark } from "./equipment-icons";
import { explainResult, type TeamResult } from "./runtime";

export type Picking = {
  group: Group;
  replacing?: EquipmentReference;
  /** Picking the ore of the Grasta at this position. */
  oreOf?: number;
  /** The ore that Grasta carries now. */
  ore?: OreReference;
};

/** A list split by category opens with this many of each, so every category is in sight before any search. */
const preview = 6;
/** A flat list stops here. Only a list of every weapon or armor type is longer. */
const flatLimit = 200;

const textButton =
  "rounded-sm font-medium text-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus";
const help = "m-0 font-sans text-[13.5px] text-text-2";

/** The Light or Shadow points of a character, by the name the game gives them. */
export const pointsName = (alignment: "light" | "shadow" | undefined) =>
  alignment === "light"
    ? "Light points"
    : alignment === "shadow"
      ? "Shadow points"
      : "Light or Shadow points";

/**
 * The list of items for one slot. It is there before any search: Grastas and badges by category, weapons and armor from
 * the strongest down. After filling a badge or Grasta slot it stays open for the next empty one.
 */
export function SlotPicker<Token>({
  name,
  weaponType,
  armorType,
  picking,
  catalog,
  build,
  points,
  lightShadow,
  begin,
  onBuild,
  onBuildCatalog,
  onGrastaOre,
  formId,
  onLate,
  onClose,
}: Omit<BuildBoardProps<Token>, "onUnsaved"> & {
  picking: Picking;
  catalog: UseQueryResult<EquipmentCatalog>;
  /** The answer to a save that arrives after leaving the list. */
  onLate: (result: TeamResult) => void;
  onClose: () => void;
}) {
  const { group, replacing, oreOf, ore } = picking;
  const domain = domainOf[group.field];
  const [text, setText] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [landed, setLanded] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLFormElement>(null);
  /** The dialog's panel is what scrolls. Its top has the dialog's title and close button. */
  const toTop = () => root.current?.closest(".ef-sheet")?.scrollTo({ top: 0 });

  // How many of this field's slots are in use, which is also the index of the one being filled.
  const used = buildEntries(build, group.field).length;
  const filling = !replacing && oreOf === undefined;
  const need = filling ? (group.unlocks?.[used] ?? 0) : 0;

  /**
   * Typing can start at once with a keyboard. On a touch screen that would raise the on-screen keyboard over the list,
   * so the title takes focus there instead.
   */
  function settleFocus() {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    (touch ? heading : input).current?.focus({ preventScroll: true });
    toTop();
  }
  useEffect(() => {
    // The dialog moves focus to its close button when it opens; take it back.
    const frame = requestAnimationFrame(settleFocus);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the list opens
  }, []);

  const data = catalog.data;
  const limit =
    group.field === "weapon"
      ? weaponType
      : group.field === "armor"
        ? armorType
        : undefined;
  const [showAll, setShowAll] = useState(false);
  const [showSpecial, setShowSpecial] = useState(false);
  const restricted = !!limit && !showAll;
  const kinds =
    group.field === "grastas"
      ? grastaKinds
      : group.field === "badges"
        ? badgeKinds
        : null;
  const single = !!group.single;

  const sections = useMemo(() => {
    if (!data || !domain) return [];
    const all = describe(data, domain);
    // An item can only be in the build once. An ore can sit in many Grastas, so none is hidden.
    const taken = new Set(
      oreOf !== undefined || single
        ? []
        : buildEntries(build, group.field).flatMap((entry) =>
            entry.kind === "catalog" ? [entry.id] : [],
          ),
    );
    const offered =
      group.field === "special"
        ? specialGrastas(all, formId)
        : group.field === "ores"
          ? oresFirst(all)
          : group.field === "badges" ||
              (group.field === "grastas" && showSpecial)
            ? all
            : group.field === "grastas"
              ? regularGrastas(all)
              : strongestFirst(
                  equippableBy(all, restricted ? limit : undefined),
                );
    const left = offered.filter((entry) => !taken.has(entry.id));
    return kinds
      ? byKind(left, kinds)
      : [{ value: "", label: "", entries: left }];
  }, [
    data,
    domain,
    build,
    group.field,
    single,
    oreOf,
    formId,
    showSpecial,
    restricted,
    limit,
    kinds,
  ]);
  const searching = text.trim() !== "";
  const results = useMemo(
    () =>
      searchSections(
        sections.filter((section) => kind === null || section.value === kind),
        text,
      ),
    [sections, kind, text],
  );
  const best = searching ? results[0]?.entries[0] : undefined;
  const settled = useSettled(`${used}|${kind}|${showAll}|${showSpecial}`);

  /** Runs one save at a time. Until it is answered the list stays as it is and takes no other choice. */
  async function save(change: () => Promise<TeamResult>, label = "") {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setMessage(null);
    // Words typed before a slow answer are for the next slot: they replace this search instead of joining it.
    if (document.activeElement === input.current) input.current?.select();
    const result = await change();
    busy.current = false;
    // Whoever left the list may be in another one by now, so nothing here closes or takes the focus.
    if (gone.current) return onLate(result);
    setSaving(false);
    if (result.status !== "saved") return setMessage(explainResult(result));
    const next = used + 1;
    const more =
      filling &&
      !single &&
      next < group.slots &&
      !slotLocked(group.unlocks?.[next] ?? 0, points);
    if (!more) return onClose();
    setText((now) => (now === text ? "" : now));
    setLanded(
      `${label} is in slot ${next}. Choose for slot ${next + 1}, or go back.`,
    );
    settleFocus();
  }

  // The entry of a list that the choice takes the place of. A weapon or a special Grasta is replaced by any choice.
  const instead = single ? undefined : replacing;

  function pick(entry: Entry) {
    if (!domain || !data) return;
    const catalogVersion = data.version;
    const { id } = entry;
    return save(
      () =>
        oreOf === undefined
          ? onBuildCatalog(
              group.field,
              { add: { domain, id }, catalogVersion, instead },
              begin(),
            )
          : onGrastaOre(oreOf, { add: { id }, catalogVersion }, begin()),
      entry.name,
    );
  }

  function typed() {
    const typedName = text.trim();
    if (!typedName) return;
    if (oreOf !== undefined)
      return save(() => onGrastaOre(oreOf, { typed: typedName }, begin()));
    const lines = typedLines(build, group.field);
    if (lines.split("\n").includes(typedName)) {
      setMessage(`${typedName} is already in this build.`);
      return;
    }
    return save(
      () =>
        instead
          ? onBuildCatalog(group.field, { typed: typedName, instead }, begin())
          : onBuild(
              group.field,
              single || !lines ? typedName : `${lines}\n${typedName}`,
              begin(),
            ),
      typedName,
    );
  }

  /** Enter takes the first match. It only keeps the typed words when the catalog has no answer for them. */
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!searching || (domain && catalog.isPending)) return;
    void (best ? pick(best) : typed());
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter and Escape belong to the input method while it is composing a word (229 is how Safari says so).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && event.repeat) event.preventDefault();
    if (event.key !== "Escape") return;
    // One step at a time: Escape empties the search, then goes back to the slots, and the dialog stays.
    event.preventDefault();
    if (text && event.target === input.current) setText("");
    else onClose();
  }

  const showKind = (value: string | null) => {
    setKind(value);
    toTop();
  };
  const current = replacing ?? ore;
  const currentName =
    current?.kind === "user-defined"
      ? current.name
      : current && data
        ? describe(data, current.domain as PickDomain).find(
            (entry) => entry.id === current.id,
          )?.name
        : undefined;
  const listed = results.reduce(
    (sum, section) => sum + section.entries.length,
    0,
  );
  const order =
    group.field === "armor"
      ? "highest DEF first"
      : !restricted
        ? "highest ATK first, MATK for staffs"
        : limit === "staff"
          ? "highest MATK first"
          : "highest ATK first";

  const row = (entry: Entry) => (
    <li key={entry.id} className="min-w-0">
      <button
        type="button"
        aria-disabled={saving || undefined}
        onClick={() => void pick(entry)}
        className={cn(
          "flex size-full min-h-12 items-center gap-3 rounded-md border bg-surface px-3 text-left font-sans hover:bg-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
          entry === best ? "border-selected-border" : "border-border",
          saving && "cursor-progress opacity-60",
        )}
      >
        {domain === "ores" && (
          <OreMark id={entry.id} size={18} className="shrink-0 text-text-2" />
        )}
        {domain === "badges" && (
          <BadgeMark
            category={entry.category}
            className="shrink-0 text-text-2"
          />
        )}
        {domain === "grastas" && (
          <GrastaMark
            category={entry.category}
            className="shrink-0 text-text-2"
          />
        )}
        <span className="min-w-0 flex-1 py-1.5">
          <span className="block text-[15px] leading-snug [overflow-wrap:anywhere]">
            {entry.name}
            {entry.released === false ? " (unreleased)" : ""}
          </span>
          {entry.detail && (
            <span className="line-clamp-2 block text-[13px] leading-snug text-text-2">
              {shortDetail(entry, !!kinds || restricted)}
            </span>
          )}
        </span>
        {entry === best && (
          <span
            aria-hidden="true"
            className="shrink-0 text-[12px] font-medium text-text-2 [@media(pointer:coarse)]:hidden"
          >
            Press Enter
          </span>
        )}
      </button>
    </li>
  );

  return (
    <form
      ref={root}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      onMouseDownCapture={settled}
      onClickCapture={settled}
      className="flex flex-col gap-3"
    >
      {/* The dialog scrolls as a whole. The way back, the slot and the search stay in sight over a long list, at the
          very edge: the offsets take back the dialog's own top padding. */}
      <div className="sticky -top-2 z-10 -mx-1 flex flex-col gap-1.5 bg-surface px-1 pb-1.5 pt-1 sm:-top-7">
        <div className="flex flex-wrap items-center gap-x-2">
          <button
            type="button"
            onClick={onClose}
            className="-ml-2 flex h-11 items-center gap-1 rounded-md px-2 font-sans text-[14px] text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Equipment
          </button>
          <h3
            ref={heading}
            tabIndex={-1}
            className="m-0 font-sans text-[17px] font-semibold text-text outline-none"
          >
            {current ? "Change" : "Choose"} {group.noun}
            {filling && group.slots > 1 && (
              <span className="font-normal text-text-2">
                {" "}
                for slot {used + 1} of {group.slots}
              </span>
            )}
          </h3>
        </div>
        <label htmlFor={inputId} className="sr-only">
          {domain
            ? `Search ${group.label.toLowerCase()}`
            : `Name of the ${group.noun}`}
        </label>
        <input
          id={inputId}
          ref={input}
          type="search"
          autoComplete="off"
          enterKeyHint={best ? "go" : "done"}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            toTop();
          }}
          placeholder={
            !domain
              ? `Type the ${group.noun}'s name`
              : domain === "ores" || domain === "badges"
                ? "Search by name or effect"
                : "Search by name or stat"
          }
          className="h-12 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[16px] focus-visible:outline-2 focus-visible:outline-focus"
        />
      </div>
      {/* The status is there before it has words, so that it is announced; empty, it takes no room. */}
      <div className={cn(!currentName && !landed && "-mb-3")}>
        {currentName && <p className={help}>Now: {currentName}</p>}
        <p role="status" className={help}>
          {landed}
        </p>
      </div>
      {need > 0 && points === undefined && (
        <p className={help}>
          In the game this slot needs {need} {pointsName(lightShadow)}. The
          points of {name} are not known here, so it stays open.
        </p>
      )}
      {oreOf !== undefined && ore && (
        <button
          type="button"
          onClick={() => void save(() => onGrastaOre(oreOf, null, begin()))}
          className="flex min-h-12 w-full items-center gap-2 rounded-md border border-border-control bg-surface px-3 text-left font-sans text-[15px] text-text hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
        >
          <X size={16} aria-hidden="true" />
          No ore
        </button>
      )}
      {kinds && sections.length > 1 && (
        <div
          role="group"
          aria-label={`${group.noun} category`}
          className="flex flex-wrap gap-1.5"
        >
          {[{ value: null, label: "All" }, ...sections].map((choice) => (
            <FilterChip
              key={choice.label}
              pressed={kind === choice.value}
              onClick={() => showKind(choice.value)}
              icon={
                choice.value === null ? undefined : group.field === "badges" ? (
                  <BadgeMark category={choice.value} size={14} />
                ) : (
                  <GrastaMark category={choice.value} size={14} />
                )
              }
            >
              {choice.label}
            </FilterChip>
          ))}
        </div>
      )}
      {group.field === "special" && (
        <p className={help}>
          {name}&apos;s own Valor Chant Grasta comes first, then the special
          Grastas any character can use.
        </p>
      )}
      {group.field === "grastas" && (
        <p className={help}>
          {showSpecial
            ? "Showing every Grasta, including Valor Chant and special ones. "
            : "Valor Chant and special Grastas go in the special slot. "}
          <button
            type="button"
            onClick={() => {
              setShowSpecial((value) => !value);
              showKind(null);
            }}
            className={textButton}
          >
            {showSpecial ? "Hide them" : "Show them here too"}
          </button>
        </p>
      )}
      {(group.field === "weapon" || group.field === "armor") && (
        <p className={help}>
          {restricted
            ? `Showing ${limit} only, the type ${name} equips, ${order}. `
            : `Showing every type, ${order}. `}
          {limit && (
            <button
              type="button"
              onClick={() => {
                setShowAll((value) => !value);
                toTop();
              }}
              className={textButton}
            >
              {restricted ? "Show all types" : `Show ${limit} only`}
            </button>
          )}
        </p>
      )}
      {domain && catalog.isPending && (
        <p role="status" className={help}>
          Loading the catalog…
        </p>
      )}
      {domain && catalog.isError && (
        <p role="alert" className={help}>
          The catalog could not be loaded. You can still type a name.
        </p>
      )}
      {!domain && (
        <p className={help}>
          There is no catalog for {group.label.toLowerCase()} yet. Type the name
          and press Enter.
        </p>
      )}
      {message && (
        <p role="alert" className={help}>
          {message}
        </p>
      )}
      {searching && (
        <button
          type="button"
          onClick={() => void typed()}
          className="flex min-h-11 w-full items-center gap-2 rounded-md border border-dashed border-border-control px-3 text-left font-sans text-[14px] text-text hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Plus size={16} aria-hidden="true" />
          <span className="min-w-0 truncate">
            {domain ? "Use" : "Add"} “{text.trim()}”
            {domain ? " as a typed name" : ""}
          </span>
        </button>
      )}
      {domain && data && (
        <div
          role="group"
          aria-label={`${group.label} results`}
          className="flex flex-col gap-4"
        >
          {results.map((section) => {
            const total = section.entries.length;
            // One more row takes less room than the button that would hide it.
            const cut =
              kinds && kind === null && !searching && total > preview + 1
                ? preview
                : kinds
                  ? total
                  : flatLimit;
            const rows = section.entries.slice(0, cut);
            return (
              <Results
                key={section.value}
                label={section.label}
                total={total}
                more={
                  total > rows.length &&
                  (kinds ? (
                    <button
                      type="button"
                      onClick={() => {
                        showKind(section.value);
                        settleFocus();
                      }}
                      className={cn(
                        textButton,
                        "min-h-11 self-start px-1 font-sans text-[14px]",
                      )}
                    >
                      See all {total} in {section.label}
                    </button>
                  ) : (
                    <p className={help}>
                      Showing the first {rows.length} of{" "}
                      {total.toLocaleString("en-US")}. Search to narrow it down.
                    </p>
                  ))
                }
              >
                {rows.map(row)}
              </Results>
            );
          })}
          {listed === 0 && (
            <p className={help}>
              Nothing in the catalog matches.
              {kind !== null && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => showKind(null)}
                    className={textButton}
                  >
                    Search every category
                  </button>
                </>
              )}
            </p>
          )}
        </div>
      )}
    </form>
  );
}

/** What a row says under the name. The type or category is left out when the list already says it. */
function shortDetail(entry: Entry, said: boolean) {
  const kind = entry.type ?? entry.category;
  return said
    ? entry.detail
        .split(" · ")
        .filter((part) => part !== kind)
        .join(" · ")
    : entry.detail;
}

function Results({
  label,
  total,
  more,
  children,
}: {
  /** Empty for a list without categories. */
  label: string;
  total: number;
  more: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={label ? id : undefined}
      className="flex flex-col gap-1.5"
    >
      {label && (
        <h4
          id={id}
          className="m-0 flex items-baseline gap-2 font-serif text-[17px] font-normal text-gold-ink"
        >
          {label}
          <span className="font-sans text-[13px] tabular-nums text-text-2">
            {total}
          </span>
        </h4>
      )}
      <ul className="m-0 grid list-none grid-cols-1 gap-1.5 p-0 sm:grid-cols-2">
        {children}
      </ul>
      {more}
    </section>
  );
}
