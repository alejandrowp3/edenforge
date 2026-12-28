"use client";

import { Plus } from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import { StyleBadge } from "../../components/codex/controls";
import { cn } from "../../lib/cn";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import type { TeamOwnership } from "./composition";
import { positionLabels, positionNumerals, sidekickLabels } from "./picks";
import { elementOf, formTitle, ownershipText } from "./present";
import { renditionSource } from "../catalog/portrait";
import { visibleAlias } from "../catalog/display";
import { ElementIcon, StarGlyph } from "../../components/icons";
import {
  awakeningRecordText,
  type AwakeningRecord,
} from "../collection/awakening";
import type {
  Position,
  SidekickPosition,
  SidekickReference,
  Team,
} from "./model";
import { sidekickName, sidekickStatus } from "./sidekicks";
import { SeatBuild } from "./seat-build";

export function OwnershipMark({ ownership }: { ownership: TeamOwnership }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-sans text-[12.5px] font-medium max-md:font-stretch-[94%]",
        ownership === "owned" ? "text-owned-ink" : "text-missing-ink",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-2 shrink-0 rounded-full border",
          ownership === "owned" && "border-owned bg-owned",
          ownership === "unowned" && "border-missing-border",
          ownership === "not-recorded" && "border-dashed border-missing-border",
          (ownership === "unknown" || ownership === "loading") &&
            "border-dotted border-missing-border",
        )}
      />
      {ownershipText[ownership].short}
    </span>
  );
}

/** The star of a character recorded as Stellar Awakened. It says nothing when there is no such record. */
export function AwakeningMark({
  awakening,
  className,
}: {
  awakening: AwakeningRecord;
  className?: string;
}) {
  if (awakening === "none") return null;
  const listed = awakening === "verified";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 font-sans text-[12.5px] font-medium max-md:font-stretch-[94%]",
        listed ? "text-sa-ink" : "text-unknown-ink",
        className,
      )}
    >
      <StarGlyph
        size={13}
        filled={listed}
        className={listed ? "text-sa" : "text-unknown-ink"}
      />
      {awakeningRecordText[awakening].short}
    </span>
  );
}

/** The star alone, where there is no room for its words. The control around it says them to a screen reader. */
export function AwakeningStar({
  awakening,
  className,
}: {
  awakening: AwakeningRecord;
  className?: string;
}) {
  if (awakening === "none") return null;
  const listed = awakening === "verified";
  return (
    <span
      aria-hidden="true"
      title={awakeningRecordText[awakening].label}
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-full bg-plate",
        className,
      )}
    >
      <StarGlyph
        size={14}
        filled={listed}
        className={listed ? "text-sa" : "text-unknown-ink"}
      />
    </span>
  );
}

type SeatProps = {
  position: Position;
  team: Team;
  form: Form | undefined;
  catalog: Catalog;
  ownership: TeamOwnership;
  awakening: AwakeningRecord;
  selected: boolean;
  points?: number;
  onSelect: (position: Position) => void;
  /** A tap on the equipment area of a filled seat. */
  onOpenEquipment?: (position: Position) => void;
};

function seatName(props: SeatProps) {
  const assignment = props.team.slots[props.position].assignment;
  if (!assignment) return null;
  return props.form ? formTitle(props.form) : "Unavailable form";
}

/** Visible name. The Alter alias is a separate line, so it is not repeated here. */
function visibleName(props: SeatProps) {
  return props.team.slots[props.position].assignment
    ? (props.form?.name ?? "Unavailable form")
    : null;
}

function seatDescription(props: SeatProps) {
  const { position, team, form, ownership, awakening } = props;
  const { assignment, intent } = team.slots[position];
  const label = positionLabels[position];
  const base = assignment
    ? `${label}: ${seatName(props)}${form ? `, ${styleLabels[form.style]}` : ""}. ${ownershipText[ownership].label}.${awakening === "none" ? "" : ` ${awakeningRecordText[awakening].label}.`}`
    : `${label}: empty. Add a traveller.`;
  return `${base}${intent ? ` Role: ${intent}.` : ""}${assignment?.notes ? " Has a character note." : ""}`;
}

/** The star, or its empty place when `keep` asks for one. */
function SeatAwakening({
  awakening,
  keep,
  className,
}: {
  awakening: AwakeningRecord;
  keep: boolean;
  className?: string;
}) {
  const empty = awakening === "none";
  return (
    <AwakeningMark
      awakening={empty && keep ? "verified" : awakening}
      className={cn(empty && "invisible", className)}
    />
  );
}

/** What a seat may still get from a collection that is being read. */
const expects = ({ ownership, form }: SeatProps) => ({
  star: ownership === "loading" && form?.stellar === true,
  points: ownership === "loading" && form?.lightShadow !== undefined,
});

/**
 * The rows the four front seats share. When one of them has a star or points, or may get them, the others keep that row
 * empty: their equipment lines up, and the seats stay as they are when the collection arrives. Only a row that nobody
 * turns out to need goes away then.
 */
export function frontRows(seats: readonly SeatProps[]) {
  return {
    star: seats.some((seat) => seat.awakening !== "none" || expects(seat).star),
    points: seats.some(
      (seat) => seat.points !== undefined || expects(seat).points,
    ),
  };
}

/** Frontline seat: a crest tile with the numeral, style, name, ownership and, once it is set, the position's role. */
export function FrontSeat({
  rows,
  ...props
}: SeatProps & { rows: ReturnType<typeof frontRows> }) {
  const { position, team, form, catalog, ownership, selected, onSelect } =
    props;
  const slot = team.slots[position];
  return (
    <li className="relative flex min-w-0 flex-col" data-flip={form?.id}>
      <span
        data-fx="halo"
        aria-hidden="true"
        className="pointer-events-none absolute -inset-[7px] z-[1] rounded-[18px] opacity-0"
        style={{
          boxShadow:
            "0 0 0 2px rgba(227,203,143,.95),0 0 34px rgba(227,203,143,.85)",
        }}
      />
      <button
        type="button"
        id={`seat-${position}`}
        aria-pressed={selected}
        aria-label={seatDescription(props)}
        aria-keyshortcuts={String(position + 1)}
        onClick={(event) => {
          if (
            props.onOpenEquipment &&
            slot.assignment &&
            (event.target as HTMLElement).closest("[data-seat-equipment]")
          ) {
            props.onOpenEquipment(position);
          } else onSelect(position);
        }}
        className={cn(
          "ef-seat group relative flex w-full min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-raised text-left shadow-ef-2 transition-[border-color,box-shadow,transform] duration-[420ms] [transition-timing-function:var(--ef-spring-lift)] motion-reduce:transition-none",
          selected
            ? "-translate-y-1.5 border-transparent shadow-[0_0_0_2px_var(--ef-canvas),0_0_0_4px_var(--ef-text)]! motion-reduce:translate-y-0"
            : "border-border-deco hover:border-border-control",
        )}
      >
        <span className="ef-arch relative block">
          {form ? (
            <PortraitArt
              name={form.name}
              element={elementOf(form)}
              src={renditionSource(form, catalog, "card")}
              fallbackSrc={renditionSource(form, catalog, "thumbnail")}
              stage
              initialSize={44}
              glyphSize={16}
              frameOpacity={0}
              className="aspect-[4/5] rounded-none"
              objectY={36}
            />
          ) : (
            <span
              aria-hidden="true"
              className={cn(
                "grid aspect-[4/5] w-full place-items-center border-b border-dashed border-border-control bg-sunken text-text-3",
              )}
            >
              <Plus size={28} strokeWidth={1.5} />
            </span>
          )}
          <span
            aria-hidden="true"
            className="ef-numeral absolute left-2 top-2 grid min-w-7 place-items-center rounded-md bg-raised px-1.5 py-1 font-serif text-[14px] leading-none text-text shadow-[0_1px_4px_rgba(0,0,0,.18)] md:min-w-9 md:text-[17px]"
          >
            {positionNumerals[position]}
          </span>
          {form && (
            <span
              aria-hidden="true"
              className="absolute right-2 top-2 max-md:hidden grid size-7 place-items-center rounded-full bg-plate md:size-[30px]"
            >
              <ElementIcon element={elementOf(form)} size={16} />
            </span>
          )}
          {/* Four seats share a phone's width: the star alone, where the element is on a wider screen. */}
          {form && (
            <AwakeningStar
              awakening={props.awakening}
              className="absolute right-1.5 top-1.5 md:hidden"
            />
          )}
          {form && form.style !== "NS" && (
            <span className="absolute bottom-2 left-2 hidden md:block">
              <StyleBadge style={form.style} label={styleLabels[form.style]} />
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 px-2 pb-2 pt-1.5">
          <span className="font-serif text-[15px] leading-[1.15] [overflow-wrap:anywhere] md:text-[19px]">
            {visibleName(props) ?? (
              <>
                Add<span className="max-md:hidden"> a traveller</span>
              </>
            )}
          </span>
          {form && visibleAlias(form) && (
            <span className="font-sans text-[12px] font-medium leading-tight text-gold-ink [overflow-wrap:anywhere]">
              {visibleAlias(form)}
            </span>
          )}
          {form && (
            <span className="font-sans text-[12.5px] leading-tight text-text-2">
              {styleLabels[form.style]}
            </span>
          )}
          {slot.assignment && <OwnershipMark ownership={ownership} />}
          {slot.assignment && (
            <SeatAwakening
              awakening={props.awakening}
              keep={rows.star}
              className="max-md:hidden"
            />
          )}
          {slot.assignment && (
            <SeatBuild
              build={slot.assignment.build}
              points={props.points}
              keepPoints={rows.points}
              lightShadow={form?.lightShadow}
              weaponType={form?.weapon}
              armorType={form?.armor}
            />
          )}
          {slot.intent && (
            <span className="mt-auto block max-w-[calc(100%+8px)] self-center rounded-[13px] border border-border-deco bg-surface-2 px-1 py-0.5 text-center font-sans text-[12px] font-medium leading-tight text-gold-ink [overflow-wrap:anywhere] md:max-w-full md:px-2.5 md:text-[13px]">
              {slot.intent}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Optional reserve seat: a compact horizontal card. */
export function ReserveSeat(props: SeatProps) {
  const { position, team, form, catalog, ownership, selected, onSelect } =
    props;
  const slot = team.slots[position];
  return (
    <li className="min-w-0">
      <button
        type="button"
        id={`seat-${position}`}
        aria-pressed={selected}
        aria-label={seatDescription(props)}
        aria-keyshortcuts={String(position + 1)}
        onClick={() => onSelect(position)}
        className={cn(
          "flex size-full min-h-[72px] min-w-0 items-center gap-2.5 rounded-md border bg-raised p-2 text-left transition-[border-color,box-shadow] duration-fast",
          selected
            ? "border-selected-border shadow-[0_0_0_1px_var(--ef-selected-border)]"
            : "hover:border-text-3",
          "border-dashed border-border-control",
        )}
      >
        <span className="block w-[52px] shrink-0">
          {form ? (
            <PortraitArt
              name={form.name}
              element={elementOf(form)}
              src={renditionSource(form, catalog, "thumbnail")}
              stage
              initialSize={20}
              glyphSize={10}
              glyphPosition="middle"
              frameOpacity={0}
              objectY={30}
            />
          ) : (
            <span
              aria-hidden="true"
              className="grid aspect-[4/5] w-full place-items-center rounded-md border border-dashed border-border-control text-text-3"
            >
              <Plus size={18} strokeWidth={1.6} />
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-sans text-[13px] font-medium text-text-3">
            Reserve {positionNumerals[position]}
            {slot.intent ? ` · ${slot.intent}` : ""}
          </span>
          <span className="font-serif text-[19px] leading-[1.15] [overflow-wrap:anywhere] max-[340px]:text-[16px]">
            {visibleName(props) ?? "Add a traveller"}
          </span>
          {form && visibleAlias(form) && (
            <span className="font-sans text-[12px] font-medium leading-tight text-gold-ink [overflow-wrap:anywhere]">
              {visibleAlias(form)}
            </span>
          )}
          {slot.assignment && (
            <span className="flex flex-wrap items-center gap-x-2.5">
              <OwnershipMark ownership={ownership} />
              <SeatAwakening
                awakening={props.awakening}
                keep={expects(props).star}
              />
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Main and Sub Sidekick medallion. Candidate, historical and user-defined references stay distinct. */
export function SidekickSeat({
  position,
  reference,
  selected,
  onSelect,
}: {
  position: SidekickPosition;
  reference: SidekickReference | null;
  selected: boolean;
  onSelect: (position: SidekickPosition) => void;
}) {
  const name = sidekickName(reference);
  return (
    <li className="min-w-0">
      <button
        type="button"
        id={`sidekick-${position}`}
        aria-pressed={selected}
        aria-label={`${sidekickLabels[position]}: ${name ?? "not set"}. ${sidekickStatus(reference)}.`}
        onClick={() => onSelect(position)}
        className={cn(
          "flex size-full min-h-[72px] min-w-0 items-center gap-3 rounded-[34px] border border-transparent py-1 pl-1 pr-4 text-left max-[90rem]:gap-2 max-[90rem]:pr-2 transition-[border-color,box-shadow] duration-fast",
          selected
            ? "border-selected-border shadow-[0_0_0_1px_var(--ef-selected-border)]"
            : "hover:bg-secondary/60",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid aspect-square size-11 shrink-0 self-center min-[90rem]:size-[60px] place-items-center rounded-full border-2 border-border-deco bg-raised font-serif text-[24px] text-gold-ink shadow-ef-1",
            !reference && "border-dashed",
          )}
        >
          {name ? name.charAt(0).toLocaleUpperCase("en") : <Plus size={16} />}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-sans text-[13px] font-medium text-text-3">
            {position === "main" ? "Main" : "Sub"}
          </span>
          <span className="font-serif text-[19px] leading-[1.15] [overflow-wrap:anywhere]">
            {name ?? "Choose a Sidekick"}
          </span>
          {reference && (
            <span className="font-sans text-[12px] leading-tight text-text-2">
              {sidekickStatus(reference)}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}
