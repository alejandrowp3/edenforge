"use client";

import type { ReactNode } from "react";
import { PortraitArt } from "../../components/codex/portrait";
import { AlignmentIcon, WeaponIcon } from "../../components/icons";
import { cn } from "../../lib/cn";
import { renditionSource } from "../catalog/portrait";
import type { Catalog, Form } from "../catalog/schema";
import { pointsFor, type Collection } from "../collection/model";
import type { Team } from "./model";
import { elementOf } from "./present";
import { Divider, partyLines } from "./party-lines";

type Seat = {
  form?: Form;
  assigned: boolean;
  points?: number;
  src: string | null;
  fallbackSrc: string | null;
};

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
  const seats: Seat[] = team.slots.map((slot) => {
    const form = slot.assignment
      ? catalog.forms.find((item) => item.id === slot.assignment?.formId)
      : undefined;
    return {
      form,
      assigned: Boolean(slot.assignment),
      src: form ? renditionSource(form, catalog, "card") : null,
      fallbackSrc: form ? renditionSource(form, catalog, "thumbnail") : null,
      points:
        form && collection ? pointsFor(collection, form.identityId) : undefined,
    };
  });
  const total = (alignment: "light" | "shadow") =>
    seats.reduce(
      (sum, seat) =>
        sum + (seat.form?.lightShadow === alignment ? (seat.points ?? 0) : 0),
      0,
    );
  const light = total("light");
  const shadow = total("shadow");
  return (
    <div className="@container relative">
      {/* Beside the names of the lines, so the cards stay where they are when the points arrive. */}
      {(light > 0 || shadow > 0) && (
        <p className="absolute right-0 top-0 flex gap-3 font-sans text-[13px] font-semibold leading-none tabular-nums text-text">
          <Total alignment="light" value={light} />
          <Total alignment="shadow" value={shadow} />
        </p>
      )}
      <div className={partyLines.lines}>
        <Line
          label="Front line"
          seats={seats.slice(0, 4)}
          {...partyLines.front}
        />
        <Divider />
        <Line
          label="Reserves"
          seats={seats.slice(4)}
          {...partyLines.reserves}
        />
      </div>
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
  columns,
  share,
}: {
  label: string;
  seats: Seat[];
  columns: string;
  share: string;
}) {
  return (
    <div className={cn("min-w-0", share)}>
      <h4 className="mb-1 font-serif text-[13px] leading-none text-text-2">
        {label}
      </h4>
      <ol className={cn("m-0 grid list-none gap-1 p-0", columns)}>
        {seats.map((seat, index) => (
          <li key={index} className="min-w-0">
            {seat.assigned ? (
              <Card seat={seat} />
            ) : (
              // Shaped like a card, so an empty line stands as tall as a filled one.
              <span className="flex h-full flex-col rounded-md border border-dashed border-border-control font-sans text-[12px] text-text-3">
                <span className="grid aspect-[1/2] place-items-center">
                  Empty
                </span>
                <span className="h-[51px]" />
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Card({ seat }: { seat: Seat }): ReactNode {
  const { form, points } = seat;
  return (
    <span className="flex h-full flex-col overflow-hidden rounded-md border border-border-deco bg-party-foot">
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
      </span>
      <span className="block truncate border-y border-gold bg-party-plate px-0.5 py-1 text-center font-serif text-[13px] leading-none text-party-name">
        {form?.name ?? "Unavailable"}
      </span>
      <span className="flex min-h-7 items-center justify-center gap-1 font-sans text-[12.5px] font-semibold tabular-nums text-party-foot-text">
        {form?.lightShadow && (
          <AlignmentIcon alignment={form.lightShadow} size={12} />
        )}
        {points ?? ""}
      </span>
    </span>
  );
}
