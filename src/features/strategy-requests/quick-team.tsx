"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Search, X } from "lucide-react";
import { StyleBadge, styleShort } from "../../components/codex/controls";
import { PortraitArt } from "../../components/codex/portrait";
import { ElementIcon, elementLabels } from "../../components/icons";
import { Button } from "../../components/ui/button";
import { choiceClass, SegmentedControl } from "../../components/ui/fields";
import { cn } from "../../lib/cn";
import { styleLabels } from "../catalog/schema";
import type { Position } from "../team-builder/model";
import { positionLabels, positionNumerals } from "../team-builder/picks";
import type { FormView } from "./builder/present";
import { MosaicFace, mosaicGrid } from "./mosaic";
import {
  filterTiles,
  tilesAtFirst,
  type CollectionTile,
} from "./public-collection";

type Slots = readonly (string | null)[];
type Views = ReadonlyMap<string, FormView>;

const places = [0, 1, 2, 3, 4, 5] as const satisfies readonly Position[];

/** "Rufus AS": who it is and which one, short enough for a line that changes with every tap. */
export const shortName = ({ name, style }: FormView) =>
  style ? `${name} ${styleShort[style] ?? style}` : name;

/** How far the page has scrolled past where the search belongs: below zero once it is held at the top. */
function room(start: HTMLElement | null, tools: HTMLElement | null) {
  if (!start || !tools) return 0;
  return (
    start.getBoundingClientRect().top - parseFloat(getComputedStyle(tools).top)
  );
}

/**
 * Keeps the search in reach along a list of hundreds. `stuck` is true while the page has scrolled past where it
 * belongs. When what it shows changes, the list starts again right under it instead of somewhere above the screen.
 */
function useStickyTools(shown: string) {
  const start = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const look = () => setStuck(room(start.current, tools.current) < 0);
    look();
    window.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      window.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, []);
  const before = useRef(shown);
  useLayoutEffect(() => {
    if (before.current === shown) return;
    before.current = shown;
    const gap = room(start.current, tools.current);
    if (gap < 0) window.scrollBy(0, gap);
  }, [shown]);
  return { start, tools, stuck };
}

/**
 * One element at a time, and the same one again for all of them. A toolbar: one stop for the Tab key and arrows inside,
 * so the characters stay one press away from the search.
 */
function ElementFilter({
  elements,
  value,
  onChange,
}: {
  elements: readonly string[];
  value: string;
  onChange: (element: string) => void;
}) {
  const [last, setLast] = useState("");
  const stop = elements.includes(last) ? last : elements[0];
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = elements.indexOf(stop) + step;
    event.currentTarget
      .querySelectorAll("button")
      [(at + elements.length) % elements.length].focus();
  }
  return (
    // Eight fit on most phones; on the narrowest the seventh is cut in half, so a swipe suggests itself.
    <div
      role="toolbar"
      aria-label="Filter by element"
      data-overflow-ok
      onKeyDown={move}
      className="-mx-1.5 grid auto-cols-[minmax(44px,1fr)] grid-flow-col overflow-x-auto px-0.5 [scrollbar-width:none] max-[359px]:auto-cols-[47px] lg:mx-0 lg:flex-none"
    >
      {elements.map((name) => (
        <button
          key={name}
          type="button"
          tabIndex={name === stop ? 0 : -1}
          aria-pressed={value === name}
          aria-label={elementLabels[name]}
          title={elementLabels[name]}
          onFocus={() => setLast(name)}
          onClick={() => onChange(value === name ? "" : name)}
          className={cn(
            "grid h-11 place-items-center focus-visible:outline-offset-[-3px]",
            value === name
              ? // The element's own colour is lost on the chosen face.
                cn(choiceClass(true), "[&_svg]:text-cta-text")
              : "rounded-md hover:bg-secondary",
          )}
        >
          <ElementIcon element={name} size={19} />
        </button>
      ))}
    </div>
  );
}

/** Every character on offer, one tap each. `others` is null when the requester wants only their own characters. */
export function CharacterPicker({
  theirs,
  others,
  slots,
  onPick,
}: {
  theirs: readonly CollectionTile[];
  others: readonly CollectionTile[] | null;
  slots: Slots;
  /** Answers whether the character joined the team. */
  onPick: (tile: CollectionTile) => boolean;
}) {
  const [search, setSearch] = useState("");
  const [element, setElement] = useState("");
  const [everyone, setEveryone] = useState(false);
  const [all, setAll] = useState(false);
  const beyond = others !== null && (everyone || theirs.length === 0);
  const offered = useMemo(
    () => (beyond ? [...theirs, ...others] : theirs),
    [beyond, theirs, others],
  );
  const elements = useMemo(
    () =>
      Object.keys(elementLabels).filter((name) =>
        offered.some((tile) => tile.element === name),
      ),
    [offered],
  );
  const found = useMemo(
    () => filterTiles(offered, search, element),
    [offered, search, element],
  );
  const narrowed = search.trim() !== "" || element !== "";
  const shown = all || narrowed ? found : found.slice(0, tilesAtFirst);
  const { start, tools, stuck } = useStickyTools(
    `${search}|${element}|${everyone}`,
  );
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Someone found by name is done being looked for: the search empties for the next one. */
  function pick(event: MouseEvent<HTMLButtonElement>, tile: CollectionTile) {
    const pressed = event.currentTarget;
    const typing =
      event.detail === 0 || window.matchMedia("(pointer: fine)").matches;
    if (!onPick(tile) || !search) return;
    flushSync(() => setSearch(""));
    // Never on a touch screen: it would bring the keyboard up over the characters.
    if (typing) input.current?.focus({ preventScroll: true });
    else if (!pressed.isConnected) list.current?.focus({ preventScroll: true });
  }
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div ref={start} aria-hidden="true" className="-mb-2.5" />
      <div
        ref={tools}
        data-stuck={stuck || undefined}
        className={cn(
          "sticky top-0 z-[3] -mx-3.5 flex flex-col gap-1.5 border-b px-3.5 pb-1.5 pt-[max(6px,var(--ef-safe-top))] md:-mx-6 md:px-6 lg:top-[calc(52px+var(--ef-safe-top))] lg:-mx-3 lg:flex-row lg:items-center lg:gap-3 lg:px-3 lg:pt-1.5",
          stuck
            ? "border-border bg-plate backdrop-blur-md"
            : "border-transparent",
        )}
      >
        <label
          data-target-ok
          className="ef-field flex h-11 min-w-0 shrink-0 lg:flex-1 items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:border-focus"
        >
          <Search size={18} aria-hidden="true" className="shrink-0" />
          <input
            ref={input}
            type="search"
            aria-label="Search characters"
            placeholder="Search by name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-full min-w-0 flex-1 rounded-sm border-0 bg-transparent font-sans text-[16px] text-text placeholder:text-text-3 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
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
        {elements.length > 1 && (
          <ElementFilter
            elements={elements}
            value={element}
            onChange={setElement}
          />
        )}
      </div>
      {others !== null && theirs.length > 0 && (
        <SegmentedControl
          label="Whose characters"
          value={everyone ? "everyone" : "theirs"}
          onChange={(next) => {
            setEveryone(next === "everyone");
            setElement("");
          }}
          height={44}
          options={[
            { value: "theirs", label: "Theirs", count: theirs.length },
            { value: "everyone", label: "Everyone" },
          ]}
        />
      )}
      {narrowed && (
        <p role="status" className="sr-only">
          {found.length} of {offered.length} match
        </p>
      )}
      {found.length === 0 ? (
        <p className="py-4 font-sans text-[15px] text-text-2">
          {beyond
            ? "Nobody matches."
            : element
              ? "They don’t have anyone like that."
              : "They don’t have anyone by that name."}
        </p>
      ) : (
        <ul
          ref={list}
          tabIndex={-1}
          aria-label="Characters to choose from"
          className={cn(mosaicGrid, "focus:outline-none")}
        >
          {shown.map((tile) => (
            <PickTile
              key={tile.formId}
              tile={tile}
              at={slots.indexOf(tile.formId)}
              onPick={pick}
            />
          ))}
        </ul>
      )}
      {found.length > shown.length && (
        <Button onClick={() => setAll(true)}>Show all {found.length}</Button>
      )}
    </div>
  );
}

function PickTile({
  tile,
  at,
  onPick,
}: {
  tile: CollectionTile;
  /** Its position in the team, or -1. */
  at: number;
  onPick: (event: MouseEvent<HTMLButtonElement>, tile: CollectionTile) => void;
}) {
  const inTeam = at >= 0;
  return (
    <li className="flex min-w-0">
      <button
        type="button"
        data-form-id={tile.formId}
        aria-pressed={inTeam}
        aria-label={`${tile.label}${inTeam ? ` In your team, ${positionLabels[at as Position]}.` : ""}`}
        title={`${tile.name}, ${tile.detail}`}
        onClick={(event) => onPick(event, tile)}
        className={cn(
          "flex w-full min-w-0 overflow-hidden rounded-md border bg-surface text-left text-text transition-[border-color,box-shadow] duration-fast [contain-intrinsic-size:auto_124px] [content-visibility:auto] hover:bg-secondary",
          inTeam
            ? "border-selected-border shadow-[0_0_0_2px_var(--ef-selected-border)]"
            : "border-border",
        )}
      >
        <MosaicFace
          name={tile.name}
          element={tile.element}
          src={tile.portrait}
          style={tile.style}
          badges={tile.badges}
          place={inTeam ? positionNumerals[at as Position] : undefined}
        />
      </button>
    </li>
  );
}

function Portrait({ view, initial }: { view: FormView; initial: number }) {
  return (
    <PortraitArt
      name={view.name}
      element={view.element}
      src={view.portrait}
      initialSize={initial}
      glyphSize={0}
      frameOpacity={0}
      className="absolute inset-0 aspect-auto h-full rounded-none"
    />
  );
}

/** What a position says out loud; whether it is the one being moved is its pressed state. */
const seatLabel = (position: Position, view: FormView | undefined) =>
  `${positionLabels[position]}: ${view ? view.full : "empty"}`;

/** One position: a button that is pressed to move, replace or fill it, or a picture when nothing can be changed. */
function Seat({
  position,
  view,
  held,
  onPress,
  className,
  children,
}: {
  position: Position;
  view: FormView | undefined;
  held: boolean;
  onPress?: (position: Position) => void;
  className: string;
  children: ReactNode;
}) {
  const box = cn(
    "w-full min-w-0 overflow-hidden rounded-md border-[1.5px]",
    view
      ? "border-selected-border bg-surface"
      : "border-dashed border-border-control",
    held &&
      "border-solid border-selected-border shadow-[0_0_0_2px_var(--ef-selected-border)]",
    className,
  );
  return onPress ? (
    <button
      type="button"
      data-seat={position}
      aria-pressed={held}
      aria-label={seatLabel(position, view)}
      onClick={() => onPress(position)}
      className={cn(box, "hover:brightness-110")}
    >
      {children}
    </button>
  ) : (
    <span role="img" aria-label={seatLabel(position, view)} className={box}>
      {children}
    </span>
  );
}

type TeamProps = {
  slots: Slots;
  views: Views;
  /** The position that was pressed first. */
  held?: Position | null;
  onPress?: (position: Position) => void;
};

/** Six small positions that show the team filling up beside the characters. */
export function TeamStrip({ slots, views, held = null, onPress }: TeamProps) {
  return (
    <div className="flex w-full flex-col gap-1.5">
      <div
        aria-hidden="true"
        className="grid grid-cols-6 gap-1 font-sans text-[12px] font-semibold text-text-3 min-[360px]:gap-1.5"
      >
        <span className="col-span-4 border-b border-border pb-0.5">Front</span>
        <span className="col-span-2 border-b border-dashed border-border-control pb-0.5">
          Reserve
        </span>
      </div>
      <ul
        aria-label="Team"
        className="m-0 grid list-none grid-cols-6 gap-1 p-0 min-[360px]:gap-1.5"
      >
        {places.map((position) => {
          const formId = slots[position];
          const view = formId ? views.get(formId) : undefined;
          return (
            <li key={position} className="flex min-w-0">
              <Seat
                position={position}
                view={view}
                held={held === position}
                onPress={onPress}
                className="relative grid aspect-square min-h-11 place-items-center"
              >
                {view ? (
                  <Portrait view={view} initial={20} />
                ) : (
                  <span
                    aria-hidden="true"
                    className="font-serif text-[15px] text-text-3"
                  >
                    {positionNumerals[position]}
                  </span>
                )}
              </Seat>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The team as a party: four in front and two in reserve, each with a name and which style they are. */
export function TeamBoard({
  slots,
  views,
  held = null,
  onPress,
  children,
}: TeamProps & {
  /** What can be done with the position being held, in the room beside the reserves. */
  children?: ReactNode;
}) {
  const line = (label: string, from: number, to: number, columns: string) => (
    <div className="min-w-0">
      <p
        aria-hidden="true"
        className="mb-1 font-serif text-[13px] leading-none text-text-2"
      >
        {label}
      </p>
      <ul
        aria-label={label}
        className={cn("m-0 grid list-none gap-1.5 p-0", columns)}
      >
        {places.slice(from, to).map((position) => {
          const formId = slots[position];
          const view = formId ? views.get(formId) : undefined;
          return (
            <li key={position} className="flex min-w-0">
              <Seat
                position={position}
                view={view}
                held={held === position}
                onPress={onPress}
                className="flex flex-col"
              >
                <span
                  aria-hidden="true"
                  // Shorter on a low laptop screen, so the note below stays in view.
                  className="relative grid aspect-[3/4] w-full place-items-center overflow-hidden lg:[@media(max-height:820px)]:aspect-square"
                >
                  {view ? (
                    <PortraitArt
                      name={view.name}
                      element={view.element}
                      src={view.card ?? view.portrait}
                      fallbackSrc={view.portrait}
                      initialSize={26}
                      glyphSize={0}
                      frameOpacity={0}
                      stage
                      objectY={30}
                      className="absolute inset-0 aspect-auto h-full rounded-none"
                    />
                  ) : (
                    <span className="font-serif text-[18px] text-text-3">
                      {positionNumerals[position]}
                    </span>
                  )}
                  {view?.style && (
                    <StyleBadge
                      style={view.style}
                      label={styleLabels[view.style]}
                      className="absolute bottom-1 left-1"
                    />
                  )}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid min-h-6 flex-1 place-items-center px-0.5 py-1 text-center font-serif text-[13px] leading-[1.15] [overflow-wrap:anywhere]",
                    view &&
                      "border-t border-gold bg-party-plate text-party-name",
                  )}
                >
                  {view?.name}
                </span>
              </Seat>
            </li>
          );
        })}
      </ul>
    </div>
  );
  return (
    <div data-team className="flex w-full flex-col gap-3 text-left">
      {line("Front line", 0, 4, "grid-cols-4")}
      <div className="grid grid-cols-2 gap-1.5">
        {line("Reserves", 4, 6, "grid-cols-2")}
        <div className="flex min-w-0 flex-col items-center justify-center gap-2 pl-2 pt-4 text-center font-sans text-[14px] leading-[1.35] text-text-2">
          {children}
        </div>
      </div>
    </div>
  );
}
