"use client";

import {
  useEffect,
  useEffectEvent,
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
  canRepeat,
  type EquipmentReference,
  type OreReference,
} from "./build";
import type { BuildBoardProps, Group, OreSlot } from "./build-slots";
import { useSettled } from "./double-click";
import {
  badgeKinds,
  byKind,
  describe,
  domainOf,
  equippableBy,
  grastaKinds,
  missingFrom,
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
import { fold } from "./roster-search";
import { explainResult, type TeamResult } from "./result";

export type Picking = {
  group: Group;
  replacing?: EquipmentReference;
  /** The position of the one being replaced, since several can be alike. */
  at?: number;
  /** Picking the ore of this Grasta. */
  oreOf?: OreSlot;
  /** The ore that Grasta carries now. */
  ore?: OreReference;
};

/** A list split by category opens with this many of each, so every category is in sight before any search. */
const preview = 6;
/** A flat list stops here. Only a list of every weapon or armor type is longer. */
const flatLimit = 200;

// Inside a sentence, but as tall to a finger as any other control.
const textButton =
  "-my-3 rounded-sm py-3 font-medium text-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus";
const help = "m-0 font-sans text-[13.5px] text-text-2 [overflow-wrap:anywhere]";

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
  begin,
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
  /** Back to the slots, after a choice or without one. */
  onClose: (chosen: boolean) => void;
}) {
  const { group, replacing, at, oreOf, ore } = picking;
  const repeats = canRepeat(group.field);
  const domain = domainOf[group.field];
  const [text, setText] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [landed, setLanded] = useState("");
  /** What went in the last slot, from the catalog or typed, to put it in the next one too. */
  const [last, setLast] = useState<Entry | string | null>(null);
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
  /**
   * The dialog's panel is what scrolls. Its top has the dialog's title and close button, which a screen as short as a
   * phone on its side has no room for.
   */
  function toTop() {
    const panel = root.current?.closest(".ef-sheet");
    if (!panel || !root.current) return;
    const short = window.matchMedia("(max-height: 480px)").matches;
    const above =
      root.current.getBoundingClientRect().top -
      panel.getBoundingClientRect().top;
    panel.scrollTo({ top: short ? panel.scrollTop + above : 0 });
  }

  // How many of this field's slots are in use, which is also the index of the one being filled.
  const used = buildEntries(build, group.field).length;
  const filling = !replacing && oreOf === undefined;
  const need = filling ? (group.unlocks?.[used] ?? 0) : 0;
  // Another tab or device can take the slot this list was opened for.
  const full =
    filling &&
    !group.single &&
    !saving &&
    (used >= group.slots || slotLocked(need, points));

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

  const all = useMemo(
    () => (data ? describe(data, domain) : []),
    [data, domain],
  );
  const sections = useMemo(() => {
    // A list holds an item once, except the Grastas. An ore can sit in many Grastas, so none is hidden.
    const taken = new Set(
      oreOf !== undefined || single || repeats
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
    all,
    build,
    group.field,
    single,
    repeats,
    oreOf,
    formId,
    showSpecial,
    restricted,
    limit,
    kinds,
  ]);
  const searching = text.trim() !== "";
  const { results, widened, missing } = useMemo(() => {
    const chosen = sections.filter(
      (section) => kind === null || section.value === kind,
    );
    const inKind = searchSections(chosen, text);
    // A category that does not have what the search asks for gives way to the others that do.
    const widened = !!missingFrom(
      inKind,
      sections.flatMap((section) => section.entries),
      text,
    );
    const results = widened ? searchSections(sections, text) : inKind;
    return { results, widened, missing: missingFrom(results, all, text) };
  }, [sections, all, kind, text]);
  const best = searching && !missing ? results[0]?.entries[0] : undefined;
  const settled = useSettled(`${used}|${kind}|${showAll}|${showSpecial}`);

  /** Runs one save at a time. Until it is answered the list stays as it is and takes no other choice. */
  async function save(
    change: () => Promise<TeamResult>,
    what: Entry | string = "",
  ) {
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
    if (!more) return onClose(true);
    setText((now) => (now === text ? "" : now));
    const label = typeof what === "string" ? what : what.name;
    setLanded(`${label} is in slot ${next}. Now choose for slot ${next + 1}.`);
    setLast(what);
    settleFocus();
  }

  // The entry of a list that the choice takes the place of. A weapon or a special Grasta is replaced by any choice.
  const instead = single ? undefined : replacing;

  function pick(entry: Entry) {
    if (!data) return;
    const catalogVersion = data.version;
    const { id } = entry;
    return save(
      () =>
        oreOf === undefined
          ? onBuildCatalog(
              group.field,
              { add: { domain, id }, catalogVersion, instead, at },
              begin(),
            )
          : onGrastaOre(oreOf, { add: { id }, catalogVersion }, begin()),
      entry,
    );
  }

  function typed(typedName = text.trim()) {
    if (!typedName) return;
    if (oreOf !== undefined)
      return save(() => onGrastaOre(oreOf, { typed: typedName }, begin()));
    if (
      !repeats &&
      buildEntries(build, group.field).some(
        (entry) => entry.kind === "user-defined" && entry.name === typedName,
      )
    ) {
      setMessage(`${typedName} is already in this build.`);
      return;
    }
    return save(
      () =>
        onBuildCatalog(group.field, { typed: typedName, instead, at }, begin()),
      typedName,
    );
  }

  /** Enter takes the first match. It only keeps the typed words when the catalog has no answer for them. */
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!searching || full || missing || catalog.isPending) return;
    void (best ? pick(best) : typed());
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter belongs to the input method while it is composing a word (229 is how Safari says so).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && event.repeat) event.preventDefault();
  }

  /**
   * One step at a time: Escape empties the search, then goes back to the slots, and the dialog stays. It is heard from
   * the whole page, since a press on an empty part of the dialog leaves no control with the focus.
   */
  const onEscape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (text && event.target === input.current) setText("");
    else onClose(false);
  });
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => onEscape(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);

  const showKind = (value: string | null) => {
    setKind(value);
    toTop();
  };
  const nameOf = (reference: EquipmentReference | OreReference | undefined) =>
    reference?.kind === "user-defined"
      ? reference.name
      : reference && data
        ? describe(data, reference.domain as PickDomain).find(
            (entry) => entry.id === reference.id,
          )?.name
        : undefined;
  const current = replacing ?? ore;
  const currentName = nameOf(current);
  /** Why the item the search asks for is not in the list, and what to do about it. */
  function whyMissing(entry: Entry) {
    const held =
      single || repeats
        ? -1
        : buildEntries(build, group.field).findIndex(
            (other) => other.kind === "catalog" && other.id === entry.id,
          );
    if (held >= 0) {
      // Found by what it does: several share a name, so say which one.
      const byName = fold(entry.name).includes(fold(text.trim()));
      const which = byName ? entry.name : `${entry.name} (${entry.detail})`;
      return `${which} is already in slot ${held + 1}.`;
    }
    if (restricted)
      return `${entry.name} is another type, ${entry.type}. Show all types to choose it.`;
    if (entry.category === "vc" && formId && !entry.forms?.includes(formId))
      return `${entry.name} is another character's Valor Chant Grasta.`;
    if (group.field === "grastas")
      return `${entry.name} goes in the special slot. Show them here too to choose it.`;
    return `${entry.name} does not go in this slot.`;
  }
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
          "flex size-full min-h-12 items-center gap-3 rounded-sm border bg-surface px-3 text-left font-serif hover:bg-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
          entry === best
            ? "border-selected-border"
            : "ef-field border-border-control",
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
            <span className="line-clamp-2 block font-sans text-[13px] leading-snug text-text-2">
              {shortDetail(entry, !!kinds || restricted)}
            </span>
          )}
        </span>
        {entry === best && (
          <span
            aria-hidden="true"
            className="shrink-0 font-sans text-[12px] font-medium text-text-2 [@media(pointer:coarse)]:hidden"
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
      // As tall as the window, so the second half of a double tap lands in it while the list is still loading. What takes
      // the focus with the keyboard stops short of the bar that stays at the top.
      className="flex grow flex-col gap-3 [&>:not(:first-child)_button]:scroll-mt-36 [&>button]:scroll-mt-36"
    >
      {/* The dialog scrolls as a whole. The way back, the slot and the search stay in sight over a long list, at the
          very edge: the offsets take back the dialog's own top padding. A short screen has no room to spare for it. */}
      <div className="sticky -top-2 z-10 -mx-1 flex flex-col gap-1.5 bg-surface px-1 pb-1.5 pt-1 sm:-top-7 [@media(max-height:480px)]:static">
        <div className="flex flex-wrap items-center gap-x-2">
          <button
            type="button"
            onClick={() => onClose(false)}
            className="-ml-2 flex h-11 items-center gap-1 rounded-md px-2 font-serif text-[14px] text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Equipment
          </button>
          <h3
            ref={heading}
            tabIndex={-1}
            className="m-0 font-serif text-[17px] font-semibold text-text outline-none"
          >
            {current ? "Change" : "Choose"} {group.noun}
            {filling && group.slots > 1 && !full && (
              <span className="font-normal text-text-2">
                {" "}
                for slot {Math.min(used + 1, group.slots)} of {group.slots}
              </span>
            )}
            {oreOf && nameOf(oreOf.grasta) && (
              <span className="font-normal text-text-2 [overflow-wrap:anywhere]">
                {" "}
                for {nameOf(oreOf.grasta)}
              </span>
            )}
          </h3>
        </div>
        <label htmlFor={inputId} className="sr-only">
          Search {group.label.toLowerCase()}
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
            domain === "ores" || domain === "badges"
              ? "Search by name or effect"
              : "Search by name or stat"
          }
          className="h-12 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[16px] focus-visible:outline-2 focus-visible:outline-focus"
        />
        {message && (
          <p role="alert" className={cn(help, "text-text")}>
            {message}
          </p>
        )}
      </div>
      {/* The status is there before it has words, so that it is announced; empty, it takes no room. */}
      <div className={cn(!currentName && !landed && "-mb-3")}>
        {currentName && <p className={help}>Now: {currentName}</p>}
        <p role="status" className={help}>
          {landed}
        </p>
        {repeats && filling && last && !full && (
          <button
            type="button"
            data-repeats="same"
            aria-disabled={saving || undefined}
            onClick={() =>
              void (typeof last === "string" ? typed(last) : pick(last))
            }
            className={cn(textButton, "min-h-11 font-serif text-[14px]")}
          >
            Add the same one to slot {used + 1}
          </button>
        )}
      </div>
      {/* What the mark on the first row says to the eye. */}
      <p role="status" className="sr-only">
        {best && `Enter chooses ${best.name}.`}
      </p>
      {oreOf !== undefined && ore && (
        <button
          type="button"
          onClick={() => void save(() => onGrastaOre(oreOf, null, begin()))}
          className="ef-field flex min-h-12 w-full items-center gap-2 rounded-md border border-border-control bg-surface px-3 text-left font-serif text-[15px] text-text hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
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
              settleFocus();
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
                settleFocus();
              }}
              className={textButton}
            >
              {restricted ? "Show all types" : `Show ${limit} only`}
            </button>
          )}
        </p>
      )}
      {full && (
        <p role="alert" className={help}>
          There is no open {group.noun} slot left. Go back to change one.
        </p>
      )}
      {!data && catalog.isFetching && (
        <p role="status" className={help}>
          Loading the catalog…
        </p>
      )}
      {!data && catalog.isError && !catalog.isFetching && (
        <p role="alert" className={help}>
          The catalog could not be loaded. You can still type a name.{" "}
          <button
            type="button"
            onClick={() => void catalog.refetch()}
            className={textButton}
          >
            Try again
          </button>
        </p>
      )}
      {widened && (
        <p role="status" className={help}>
          Not in {kinds?.find(({ value }) => value === kind)?.label}, so every
          category is shown.
        </p>
      )}
      {missing && (
        <p role="status" className={help}>
          {whyMissing(missing)}
        </p>
      )}
      {searching && !full && (
        <button
          type="button"
          onClick={() => void typed()}
          className="flex min-h-11 w-full items-center gap-2 rounded-md border border-dashed border-border-control px-3 text-left font-serif text-[14px] text-text hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Plus size={16} aria-hidden="true" />
          <span className="min-w-0 truncate">
            Use “{text.trim()}” as a typed name
          </span>
        </button>
      )}
      {data && !full && (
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
                        "min-h-11 self-start px-1 font-serif text-[14px]",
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
          {listed === 0 && !missing && (
            <p className={help}>Nothing in the catalog matches.</p>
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
          className="m-0 flex items-baseline gap-2 font-serif text-[17px] text-gold-ink"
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
