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
import { choiceClass } from "../../components/ui/fields";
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
const longWord = /\S{9,}/;

/** "Rufus AS": who it is and which one, short enough for a line that changes with every tap. */
export const shortName = ({ name, style }: FormView) =>
  style ? `${name} ${styleShort[style] ?? style}` : name;

/** Whether the team sits next to the characters (Tailwind's lg) instead of on a screen of its own. */
export const besideCharacters = () =>
  window.matchMedia("(min-width: 64rem)").matches;

/**
 * What is under the finger can change with a tap: the search empties, or another screen comes in. For a moment the next
 * tap is the second half of the same one and not a choice. The keyboard (detail 0) is never held back.
 */
export function useSameTap() {
  const until = useRef(0);
  return {
    expect: () => {
      until.current = performance.now() + 400;
    },
    over: () => {
      until.current = 0;
    },
    is: (event: MouseEvent) =>
      event.detail > 0 && performance.now() < until.current,
  };
}

/** How far the page has scrolled past where the search belongs: below zero once it is held at the top. */
function room(start: HTMLElement | null, tools: HTMLElement | null) {
  if (!start || !tools) return 0;
  return (
    start.getBoundingClientRect().top - parseFloat(getComputedStyle(tools).top)
  );
}

/**
 * Keeps the search in reach along a list of hundreds. `stuck` is true while the page has scrolled past where it
 * belongs. When what it shows changes, the list starts again right under it instead of somewhere above the screen; on a
 * phone, typing also brings the search to the top, so what it finds is not behind the keyboard.
 */
function useStickyTools(shown: string, typing: boolean) {
  const start = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const look = () =>
      setStuck(
        room(start.current, tools.current) < 0 &&
          getComputedStyle(tools.current!).position === "sticky",
      );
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
    if (gap < 0 || (typing && !besideCharacters())) window.scrollBy(0, gap);
  }, [shown, typing]);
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
    // Alt and an arrow is the browser's own Back.
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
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
          <ElementIcon element={name} size={19} drawn />
        </button>
      ))}
    </div>
  );
}

/**
 * Every character on offer, one tap each. Whose they are is never left to guess: the requester's own come first, and
 * anyone else is in a group of their own, faded. With `only`, the others cannot be used and appear just when a name
 * is looked for, so "they don't have that one" has an answer.
 */
export function CharacterPicker({
  theirs,
  others,
  only,
  legend,
  slots,
  onPick,
  sameTap,
}: {
  theirs: readonly CollectionTile[];
  others: readonly CollectionTile[];
  only: boolean;
  /** What the stars mean, right above the first of them. */
  legend?: ReactNode;
  slots: Slots;
  /** Answers whether the character found has its place. */
  onPick: (tile: CollectionTile) => boolean;
  sameTap: ReturnType<typeof useSameTap>;
}) {
  const [search, setSearch] = useState("");
  const [element, setElement] = useState("");
  const [beyond, setBeyond] = useState(false);
  const [all, setAll] = useState(false);
  // Without any of theirs there is only one group: the whole game.
  const none = theirs.length === 0;
  const main = none ? others : theirs;
  const offered = useMemo(
    () => (only ? theirs : [...theirs, ...others]),
    [only, theirs, others],
  );
  const elements = useMemo(
    () =>
      Object.keys(elementLabels).filter((name) =>
        offered.some((tile) => tile.element === name),
      ),
    [offered],
  );
  const found = useMemo(
    () => filterTiles(main, search, element),
    [main, search, element],
  );
  const named = search.trim() !== "";
  const narrowed = named || element !== "";
  const outside = useMemo(
    () => (none ? [] : filterTiles(others, search, element)),
    [none, others, search, element],
  );
  const apart = named || (beyond && !only);
  const extra = apart ? outside : [];
  /** On one letter most of the game matches, and the next one says who is meant. */
  const few = named && !beyond ? extra.slice(0, tilesAtFirst) : extra;
  const grouped = !none && (extra.length > 0 || !only);
  const shown = all || narrowed ? found : found.slice(0, tilesAtFirst);
  const { start, tools, stuck } = useStickyTools(
    `${search}|${element}`,
    search !== "",
  );
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const second = useRef<HTMLUListElement>(null);
  /** Someone found by name is done being looked for: the search empties for the next one. */
  function pick(event: MouseEvent<HTMLButtonElement>, tile: CollectionTile) {
    if (sameTap.is(event)) return;
    const pressed = event.currentTarget;
    const typing =
      event.detail === 0 || window.matchMedia("(pointer: fine)").matches;
    if (!onPick(tile) || !search) return;
    flushSync(() => setSearch(""));
    sameTap.expect();
    // Never on a touch screen: it would bring the keyboard up over the characters.
    if (typing) input.current?.focus({ preventScroll: true });
    else if (!pressed.isConnected) list.current?.focus({ preventScroll: true });
  }
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div ref={start} aria-hidden="true" className="-mb-2.5" />
      <div
        ref={tools}
        data-tools
        className={cn(
          // On a phone held sideways there is no height to spare: the search scrolls with the rest.
          "sticky top-0 [@media(max-height:560px)]:static z-[3] -mx-3.5 flex flex-col gap-1.5 border-b px-3.5 pb-1.5 pt-[max(6px,var(--ef-safe-top))] md:-mx-6 md:px-6 lg:top-[calc(52px+var(--ef-safe-top))] lg:-mx-3 lg:flex-row lg:items-center lg:gap-3 lg:px-3 lg:pt-1.5",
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
            onChange={(event) => {
              sameTap.over();
              setSearch(event.target.value);
            }}
            className="h-full min-w-0 flex-1 rounded-sm border-0 bg-transparent font-sans text-[16px] text-text placeholder:text-text-3 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                // The button goes away with the text, and the next name is typed here.
                input.current?.focus({ preventScroll: true });
                setSearch("");
              }}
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
      {legend}
      {narrowed && (
        <p role="status" className="sr-only">
          {found.length} of {main.length} match
          {extra.length > 0 && `, and ${extra.length} not on their list`}
        </p>
      )}
      {found.length === 0 && extra.length === 0 && (
        <p className="py-4 font-sans text-[15px] text-text-2">
          {named || none
            ? "Nobody matches."
            : "Nobody like that on their list."}
        </p>
      )}
      {grouped && found.length > 0 && (
        <GroupHeading count={found.length}>
          {/* Someone they use may not be recorded as owned. */}
          {found.every((tile) => tile.inTeam)
            ? "In their team"
            : found.some((tile) => tile.inTeam)
              ? "They have, or use in their team"
              : "They have"}
        </GroupHeading>
      )}
      {found.length > 0 && (
        <ul
          ref={list}
          tabIndex={-1}
          aria-label={
            none ? "Characters to choose from" : "Characters they have"
          }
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
        <Button
          onClick={(event) => {
            if (sameTap.is(event)) return;
            // The button goes away: the keyboard goes on with the first of those it brings.
            flushSync(() => setAll(true));
            list.current?.children[shown.length]
              ?.querySelector("button")
              ?.focus();
          }}
        >
          Show all {found.length}
        </Button>
      )}
      {extra.length > 0 && (
        <div data-apart className="mt-1 flex flex-col gap-2">
          <GroupHeading count={extra.length}>Not on their list</GroupHeading>
          <p className="-mt-1.5 font-sans text-[13px] text-text-2">
            They don’t have these, or haven’t said so.
            {only && " Only their own can go in the team."}
          </p>
          <ul
            ref={second}
            tabIndex={-1}
            aria-label="Characters not on their list"
            className={cn(mosaicGrid, "focus:outline-none")}
          >
            {few.map((tile) =>
              only ? (
                <li key={tile.formId} className="flex min-w-0">
                  <span
                    role="img"
                    aria-label={tile.label}
                    title={`${tile.name}, ${tile.detail}`}
                    className="flex w-full min-w-0 overflow-hidden rounded-md border border-dashed border-border-control [contain-intrinsic-size:auto_124px] [content-visibility:auto]"
                  >
                    <MosaicFace
                      name={tile.name}
                      element={tile.element}
                      src={tile.portrait}
                      style={tile.style}
                      dim
                    />
                  </span>
                </li>
              ) : (
                <PickTile
                  key={tile.formId}
                  tile={tile}
                  at={slots.indexOf(tile.formId)}
                  onPick={pick}
                  outside
                />
              ),
            )}
          </ul>
          {few.length < extra.length && (
            <p className="font-sans text-[13px] text-text-2">
              Keep typing to see fewer.
            </p>
          )}
        </div>
      )}
      {!only && !none && !apart && outside.length > 0 && (
        <Button
          variant="tertiary"
          onClick={(event) => {
            // It comes to where someone found by name was: a second tap there is not for it.
            if (sameTap.is(event)) return;
            flushSync(() => setBeyond(true));
            second.current?.querySelector("button")?.focus();
          }}
        >
          Show {outside.length} not on their list
        </Button>
      )}
    </div>
  );
}

function GroupHeading({
  count,
  children,
}: {
  count: number;
  children: ReactNode;
}) {
  return (
    <h3 className="font-serif text-[17px] font-semibold leading-tight">
      {children}{" "}
      <span className="font-sans text-[14px] font-medium tabular-nums text-text-2">
        {count}
      </span>
    </h3>
  );
}

function PickTile({
  tile,
  at,
  onPick,
  outside = false,
}: {
  tile: CollectionTile;
  /** Its position in the team, or -1. */
  at: number;
  onPick: (event: MouseEvent<HTMLButtonElement>, tile: CollectionTile) => void;
  /** Not one of the requester's. */
  outside?: boolean;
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
            : outside
              ? "border-dashed border-border-control"
              : "border-border",
        )}
      >
        <MosaicFace
          name={tile.name}
          element={tile.element}
          src={tile.portrait}
          style={tile.style}
          badges={tile.badges}
          dim={outside}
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
    <div className="flex w-full flex-col gap-1.5 md:max-w-[400px] md:[@media(max-height:560px)]:max-w-[310px]">
      <div
        aria-hidden="true"
        className="grid grid-cols-6 gap-1 font-sans text-[12px] font-semibold text-text-3 min-[360px]:gap-1.5 [@media(max-height:560px)]:hidden"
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
                    "grid min-h-6 flex-1 place-items-center py-1 text-center font-serif leading-[1.15] [overflow-wrap:anywhere]",
                    // A card is as narrow as 68 pixels: a long name goes a size down instead of being cut in two.
                    view && longWord.test(view.name)
                      ? "text-[13px] tracking-tight lg:text-[11px] max-[374px]:text-[11px] [@media(max-height:560px)]:text-[11px]"
                      : "px-0.5 text-[13px] lg:text-[12px] max-[359px]:text-[12px] [@media(max-height:560px)]:text-[12px]",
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
    <div
      data-team
      // On a tablet or a phone held sideways the six still fit on one screen.
      className="flex w-full max-w-[440px] flex-col gap-3 text-left [@media(max-height:560px)]:max-w-[300px]"
    >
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
