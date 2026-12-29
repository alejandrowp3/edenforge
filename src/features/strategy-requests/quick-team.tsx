"use client";

import { useMemo, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { Search, X } from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import { Button } from "../../components/ui/button";
import { SegmentedControl } from "../../components/ui/fields";
import { cn } from "../../lib/cn";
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
  onPick: (tile: CollectionTile) => void;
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
    () => [...new Set(offered.flatMap((tile) => tile.element ?? []))].sort(),
    [offered],
  );
  const found = useMemo(
    () => filterTiles(offered, search, element),
    [offered, search, element],
  );
  const narrowed = search.trim() !== "" || element !== "";
  const shown = all || narrowed ? found : found.slice(0, tilesAtFirst);
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-wrap gap-2">
        <label
          data-target-ok
          className="ef-field flex h-11 min-w-0 flex-[1_1_9rem] items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:border-focus"
        >
          <Search size={18} aria-hidden="true" className="shrink-0" />
          <input
            type="search"
            aria-label="Search characters"
            placeholder="Search by name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-full min-w-0 flex-1 rounded-sm border-0 bg-transparent font-sans text-[16px] text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-search-cancel-button]:hidden"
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
          <select
            aria-label="Filter by element"
            value={element}
            onChange={(event) => setElement(event.target.value)}
            className="h-11 w-[9.5rem] flex-none rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            <option value="">All elements</option>
            {elements.map((name) => (
              <option key={name} value={name}>
                {name.charAt(0).toUpperCase() + name.slice(1)}
              </option>
            ))}
          </select>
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
        <ul aria-label="Characters to choose from" className={mosaicGrid}>
          {shown.map((tile) => (
            <PickTile
              key={tile.formId}
              tile={tile}
              at={slots.indexOf(tile.formId)}
              onPick={onPick}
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
  onPick: (tile: CollectionTile) => void;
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
        onClick={() => onPick(tile)}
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

/**
 * Takes someone out of the team. Their place stops being a button, so the keyboard goes on from the next character in
 * the team, or from the team itself once nobody is left.
 */
function takeOut(event: MouseEvent<HTMLButtonElement>, act: () => void) {
  const pressed = event.currentTarget;
  const team = pressed.closest("ul");
  const at = team ? [...team.querySelectorAll("button")].indexOf(pressed) : -1;
  flushSync(act);
  if (!team || pressed.isConnected) return;
  const left = team.querySelectorAll("button");
  (left[Math.min(at, left.length - 1)] ?? team).focus({ preventScroll: true });
}

/** Six small positions that show the team filling up. A tap takes someone out; without `onRemove` it is a picture. */
export function TeamStrip({
  slots,
  views,
  onRemove,
}: {
  slots: Slots;
  views: Views;
  onRemove?: (position: Position) => void;
}) {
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
        tabIndex={-1}
        className="m-0 grid list-none grid-cols-6 gap-1 p-0 focus:outline-none min-[360px]:gap-1.5"
      >
        {places.map((position) => {
          const formId = slots[position];
          const view = formId ? views.get(formId) : undefined;
          const frame = cn(
            "relative grid aspect-square min-h-11 w-full place-items-center overflow-hidden rounded-md border-[1.5px]",
            view
              ? "border-selected-border bg-surface"
              : "border-dashed border-border-control",
          );
          return (
            <li key={position} className="flex min-w-0">
              {view && onRemove ? (
                <button
                  type="button"
                  aria-label={`Take ${view.full} out of ${positionLabels[position]}`}
                  onClick={(event) => takeOut(event, () => onRemove(position))}
                  className={frame}
                >
                  <Portrait view={view} initial={20} />
                </button>
              ) : (
                <span
                  role="img"
                  aria-label={`${positionLabels[position]}: ${view ? view.full : "empty"}`}
                  className={frame}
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
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The same six with their names, for looking the team over before it is sent. */
export function NamedSeats({
  slots,
  views,
  onRemove,
}: {
  slots: Slots;
  views: Views;
  onRemove: (position: Position) => void;
}) {
  return (
    <ul
      aria-label="Your team"
      tabIndex={-1}
      className="m-0 grid list-none grid-cols-3 gap-2 p-0 focus:outline-none"
    >
      {places.map((position) => {
        const formId = slots[position];
        const view = formId ? views.get(formId) : undefined;
        const spot = `${position < 4 ? "Front" : "Reserve"} ${positionNumerals[position]}`;
        const box = cn(
          "flex w-full min-w-0 flex-col overflow-hidden rounded-md border-[1.5px] text-left",
          view
            ? "border-selected-border bg-surface"
            : "border-dashed border-border-control",
        );
        const inside = (
          <>
            <span
              aria-hidden="true"
              className="relative grid aspect-square w-full place-items-center overflow-hidden"
            >
              {view ? (
                <Portrait view={view} initial={28} />
              ) : (
                <span className="font-serif text-[20px] text-text-3">
                  {positionNumerals[position]}
                </span>
              )}
            </span>
            <span aria-hidden="true" className="flex flex-col px-1.5 py-1">
              <b className="min-h-[18px] truncate font-serif text-[15px] font-semibold leading-[18px]">
                {view?.name}
              </b>
              <span className="font-sans text-[12px] text-text-3">{spot}</span>
            </span>
          </>
        );
        return (
          <li key={position} className="flex min-w-0">
            {view ? (
              <button
                type="button"
                aria-label={`Take ${view.full} out of ${positionLabels[position]}`}
                onClick={(event) => takeOut(event, () => onRemove(position))}
                className={cn(box, "hover:bg-secondary")}
              >
                {inside}
              </button>
            ) : (
              <span
                role="img"
                aria-label={`${positionLabels[position]}: empty`}
                className={box}
              >
                {inside}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
