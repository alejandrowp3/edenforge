"use client";

import type { ReactNode } from "react";
import { StyleBadge } from "../../components/codex/controls";
import { PortraitArt } from "../../components/codex/portrait";
import { AlignmentIcon, StarGlyph, WeaponIcon } from "../../components/icons";
import { cn } from "../../lib/cn";
import { renditionSource } from "../catalog/portrait";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import { pointsFor, type Collection } from "../collection/model";
import { positions, type Position, type Team } from "./model";
import { elementOf, formTitle } from "./present";
import { positionLabels } from "./picks";
import { Divider, partyLines } from "./party-lines";

type Seat = {
  position: Position;
  form?: Form;
  /** The character's id, or null in an empty seat. It can be one this catalog does not know. */
  formId: string | null;
  points?: number;
  awakened?: boolean;
  src: string | null;
  fallbackSrc: string | null;
};

/** What a board says about a character besides who it is. Undefined where it is not known. */
export type SeatFacts = { points?: number; awakened?: boolean };

function seatsOf(
  formIds: readonly (string | null)[],
  catalog: Catalog,
  facts: (form: Form) => SeatFacts,
): Seat[] {
  return positions.map((position) => {
    const formId = formIds[position];
    const form = formId
      ? catalog.forms.find((item) => item.id === formId)
      : undefined;
    return {
      position,
      formId,
      form,
      src: form ? renditionSource(form, catalog, "card") : null,
      fallbackSrc: form ? renditionSource(form, catalog, "thumbnail") : null,
      ...(form ? facts(form) : {}),
    };
  });
}

/** A saved team as a party board: four front line cards and two reserves, the way a player reads it in battle. */
export function PartyStrip({
  team,
  catalog,
  collection,
}: {
  team: Team;
  catalog: Catalog;
  /** Null while ownership is not loaded: points are unknown, so none are shown. */
  collection: Collection | null;
}) {
  const seats = seatsOf(
    team.slots.map((slot) => slot.assignment?.formId ?? null),
    catalog,
    (form) => ({
      points: collection ? pointsFor(collection, form.identityId) : undefined,
    }),
  );
  const total = (alignment: "light" | "shadow") =>
    seats.reduce(
      (sum, seat) =>
        sum + (seat.form?.lightShadow === alignment ? (seat.points ?? 0) : 0),
      0,
    );
  const light = total("light");
  const shadow = total("shadow");
  return (
    <div className="@container">
      <p className={partyLines.totals}>
        {(light > 0 || shadow > 0) && (
          <>
            <Total alignment="light" value={light} />
            <Total alignment="shadow" value={shadow} />
          </>
        )}
      </p>
      <Lines seats={seats} />
    </div>
  );
}

/**
 * The same board for a team that is read on its own, like one somebody proposes: each card also says which style of
 * the character it is and whether it is Stellar Awakened, and names are never cut.
 */
export function PartyBoard({
  formIds,
  catalog,
  facts = () => ({}),
}: {
  formIds: readonly (string | null)[];
  catalog: Catalog;
  facts?: (form: Form) => SeatFacts;
}) {
  return (
    <div className="@container">
      <Lines seats={seatsOf(formIds, catalog, facts)} full />
    </div>
  );
}

function Lines({ seats, full }: { seats: Seat[]; full?: boolean }) {
  return (
    <div className={partyLines.lines}>
      <Line
        label="Front line"
        seats={seats.slice(0, 4)}
        full={full}
        {...partyLines.front}
      />
      <Divider />
      <Line
        label="Reserves"
        seats={seats.slice(4)}
        full={full}
        {...partyLines.reserves}
      />
    </div>
  );
}

function Total({
  alignment,
  value,
}: {
  alignment: "light" | "shadow";
  value: number;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <AlignmentIcon alignment={alignment} size={13} />
      <span className="sr-only">
        {alignment === "light" ? "Light" : "Shadow"}{" "}
      </span>
      {value}
    </span>
  );
}

function Line({
  label,
  seats,
  full = false,
  columns,
  share,
}: {
  label: string;
  seats: Seat[];
  full?: boolean;
  columns: string;
  share: string;
}) {
  const nobody = seats.every((seat) => !seat.formId);
  // In the library each team has a heading of its own above these two; a board read on its own does not.
  const Heading = full ? "h3" : "h4";
  return (
    <div className={cn("min-w-0", full && "flex flex-col", share)}>
      <Heading className="mb-1 font-serif text-[13px] leading-none text-text-2">
        {label}
      </Heading>
      <ol
        className={cn(
          "m-0 grid list-none gap-1 p-0",
          full && "flex-1",
          columns,
        )}
      >
        {seats.map((seat) => (
          <li key={seat.position} className="min-w-0">
            {full && <span className="sr-only">{spoken(seat)}</span>}
            {seat.formId ? (
              <Card seat={seat} full={full} />
            ) : (
              // Shaped like a card, so an empty line stands as tall as a filled one.
              <span
                aria-hidden={full || undefined}
                className="flex h-full flex-col rounded-md border border-dashed border-border-control font-sans text-[12px] text-text-3"
              >
                <span
                  className={cn(
                    "grid place-items-center",
                    full && "flex-1",
                    // Under the front line, two empty reserves need not be as tall as portraits.
                    full && nobody
                      ? "min-h-11 @[26rem]:aspect-[1/2]"
                      : "aspect-[1/2]",
                  )}
                >
                  Empty
                </span>
                {!full && <span className="h-[51px]" />}
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A full board's seat in one sentence, so nothing on its card depends on being seen. */
function spoken({ position, form, formId, points, awakened }: Seat) {
  const label = positionLabels[position];
  if (!formId) return `${label}: empty`;
  if (!form) return `${label}: Unknown form (${formId})`;
  return `${label}: ${formTitle(form)}, ${styleLabels[form.style]}${awakened ? ". Stellar Awakened" : ""}${points === undefined ? "" : `. ${points} points`}`;
}

function Card({ seat, full }: { seat: Seat; full: boolean }): ReactNode {
  const { form, points } = seat;
  return (
    <span
      aria-hidden={full || undefined}
      className="flex h-full flex-col overflow-hidden rounded-md border border-border-deco bg-party-foot"
    >
      <span className="relative block">
        <PortraitArt
          name={form?.name ?? "?"}
          element={form ? elementOf(form) : undefined}
          src={seat.src}
          fallbackSrc={seat.fallbackSrc}
          initialSize={28}
          glyphSize={12}
          frameOpacity={0}
          stage
          objectY={30}
          className="aspect-[1/2] rounded-none [&_img]:origin-[50%_24%] [&_img]:scale-[1.35]"
        />
        {form && (
          <span className="absolute left-0.5 top-0.5 grid size-6 place-items-center rounded-full bg-plate">
            <WeaponIcon weapon={form.weapon} size={13} />
          </span>
        )}
        {full && seat.awakened && (
          <span className="absolute right-0.5 top-0.5 grid size-6 place-items-center rounded-full bg-plate text-sa">
            <StarGlyph size={14} filled />
          </span>
        )}
        {full && form && (
          <StyleBadge
            style={form.style}
            label={styleLabels[form.style]}
            className="absolute bottom-1 left-1"
          />
        )}
      </span>
      {full ? (
        <span className="grid flex-1 place-items-center border-y border-gold bg-party-plate px-0.5 py-1.5 text-center font-serif text-[11px] leading-[1.15] text-party-name [overflow-wrap:anywhere] @[17rem]:text-[13px] @[40rem]:text-[16px]">
          {form?.name ?? "Unknown form"}
        </span>
      ) : (
        <span className="block truncate border-y border-gold bg-party-plate px-0.5 py-1 text-center font-serif text-[13px] leading-none text-party-name">
          {form?.name ?? "Unavailable"}
        </span>
      )}
      <span className="flex min-h-7 items-center justify-center gap-1 font-sans text-[12.5px] font-semibold tabular-nums text-party-foot-text">
        {form?.lightShadow && (
          <AlignmentIcon alignment={form.lightShadow} size={12} />
        )}
        {points ?? ""}
      </span>
    </span>
  );
}
