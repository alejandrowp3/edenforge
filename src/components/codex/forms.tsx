"use client";

import {
  awakeningRecord,
  awakeningRecordText,
  type AwakeningRecord,
} from "../../features/collection/awakening";
import { burst, bursts, pointOf } from "../../lib/fx";

import { ChevronRight, Info } from "lucide-react";
import { cn } from "../../lib/cn";
import { styleLabels, type Form } from "../../features/catalog/schema";
import type { FormProgress } from "../../features/collection/model";
import {
  ElementIcon,
  PathIcon,
  SealGlyph,
  StarGlyph,
  WeaponIcon,
  elementKey,
  elementLabels,
  weaponName,
} from "../icons";
import { paths } from "../icon-paths";
import {
  AwakenButton,
  NoSa,
  OwnershipButton,
  OwnershipChipButton,
  RarityStars,
  StarSegment,
  StarPop,
  StyleBadge,
  awakeningOf,
  usePress,
  styleShort,
} from "./controls";
import { PortraitArt } from "./portrait";

export type FormActions = {
  readOnly: boolean;
  onToggle: (id: string) => void;
  onAwaken: (id: string, awakened: boolean) => boolean;
  onDetails: (form: Form) => void;
};

export const elementOf = (form: Form) =>
  form.elements.find((value) => value !== "none") ?? form.elements[0];

export function labelFor(form: Form) {
  const alias =
    form.alias && form.style.startsWith("AC") ? ` (${form.alias})` : "";
  return `${form.name}${alias} · ${styleLabels[form.style]}`;
}
const recordOf = (form: Form, awakened: boolean) =>
  awakeningRecord(form.stellar, awakened);
const stateText = (owned: boolean, record: AwakeningRecord) =>
  owned
    ? record === "none"
      ? "owned"
      : `owned, ${awakeningRecordText[record].label}`
    : "not owned";

/** Compact record control: one split chip with independent ownership and awakening buttons. */
export function FormChip({
  form,
  progress,
  actions,
}: {
  form: Form;
  progress?: FormProgress;
  actions: FormActions;
}) {
  const owned = progress?.owned ?? false;
  const awakened = owned && progress?.stellar === true;
  const availability = awakeningOf(form.stellar);
  const label = labelFor(form);
  if (actions.readOnly) {
    return (
      <span
        role="img"
        aria-label={`${label}: ${stateText(owned, recordOf(form, awakened))}`}
        className={cn(
          "inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-sm border pl-[7px] pr-[9px] font-sans text-[13.5px] font-semibold tracking-[0.02em]",
          owned
            ? "border-owned bg-owned-tint text-owned-ink"
            : "border-border text-missing-ink",
        )}
      >
        <SealGlyph owned={owned} size={14} />
        {styleShort[form.style]}{" "}
        {awakened && (
          <StarGlyph
            size={13}
            filled={form.stellar === true}
            className={form.stellar === true ? "text-sa" : "text-unknown-ink"}
          />
        )}
      </span>
    );
  }
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex h-11 items-stretch overflow-hidden rounded-md border transition-[background-color,border-color] duration-fast ease-out lg:h-[38px]",
        owned
          ? "border-owned bg-owned-tint"
          : "border-dashed border-missing-border",
      )}
    >
      <OwnershipChipButton
        owned={owned}
        badge={styleShort[form.style]}
        label={`Ownership for ${label}`}
        onToggle={() => actions.onToggle(form.id)}
      />
      {(availability === "available" || awakened) && (
        <StarSegment
          awakened={awakened}
          availability={availability}
          label={`Stellar Awakening for ${label}`}
          onToggle={() => actions.onAwaken(form.id, !awakened)}
        />
      )}
    </div>
  );
}

/** Comfortable record control: a full form card with two full-width buttons. */
export function FormCard({
  form,
  progress,
  actions,
}: {
  form: Form;
  progress?: FormProgress;
  actions: FormActions;
}) {
  const owned = progress?.owned ?? false;
  const awakened = owned && progress?.stellar === true;
  const availability = awakeningOf(form.stellar);
  const label = labelFor(form);
  const element = elementKey(elementOf(form));
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-2.5 rounded-md border p-2.5 transition-[background-color,border-color] duration-fast",
        owned ? "border-owned bg-owned-tint" : "border-border bg-surface",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <StyleBadge style={form.style} label={styleLabels[form.style]} />
        <span className="min-w-0 flex-1 truncate font-sans text-[13px] font-medium text-text-2">
          {styleLabels[form.style]}
        </span>
        <span title={elementLabels[element]} className="flex">
          <ElementIcon element={element} size={15} />
        </span>
        {form.weapon && (
          <span title={weaponName(form.weapon)} className="flex text-text-2">
            <WeaponIcon weapon={form.weapon} size={15} />
          </span>
        )}
        {form.lightShadow && (
          <span
            title={form.lightShadow === "light" ? "Light" : "Shadow"}
            className="flex text-text-3"
          >
            <PathIcon
              d={form.lightShadow === "light" ? paths.sun : paths.moon}
              size={14}
              stroke={1.9}
            />
          </span>
        )}
      </div>
      <div className="-mb-1 flex min-h-7 items-center justify-between gap-2">
        <RarityStars
          observed={form.rarities}
          recorded={owned ? progress?.rarity : undefined}
        />
        <button
          type="button"
          aria-label={`Details for ${label}`}
          data-details-id={form.id}
          onClick={() => actions.onDetails(form)}
          className="-my-2 -mr-1.5 flex h-11 shrink-0 items-center gap-1 rounded-sm px-1.5 font-sans text-[12.5px] font-semibold text-gold-ink hover:bg-secondary"
        >
          <Info size={13} aria-hidden="true" /> Details
        </button>
      </div>
      {actions.readOnly ? (
        <div className="flex min-h-7 items-center gap-2 font-sans text-[13.5px] font-semibold">
          <span
            className={cn(
              "flex items-center gap-1.5",
              owned ? "text-owned-ink" : "text-missing-ink",
            )}
          >
            <SealGlyph owned={owned} size={14} />
            {owned ? "Owned" : "Not owned"}
          </span>
          {awakened && (
            <span className="flex items-center gap-[5px] text-sa-ink">
              {" "}
              <StarGlyph
                size={13}
                filled={form.stellar === true}
                className={
                  form.stellar === true ? "text-sa" : "text-unknown-ink"
                }
              />{" "}
              {awakeningRecordText[recordOf(form, true)].short}
            </span>
          )}
        </div>
      ) : (
        <div className="flex gap-1.5">
          <OwnershipButton
            owned={owned}
            label={`Ownership for ${label}`}
            onToggle={() => actions.onToggle(form.id)}
          />
          {availability !== "available" && !awakened ? (
            <NoSa unverified={availability === "unknown"} />
          ) : (
            <AwakenButton
              awakened={awakened}
              availability={availability}
              label={`Stellar Awakening for ${label}`}
              onToggle={() => actions.onAwaken(form.id, !awakened)}
            />
          )}
        </div>
      )}
      {availability !== "available" && awakened && (
        <span className="-mt-1 font-sans text-[12px] font-medium text-unknown-ink">
          {" "}
          {awakeningRecordText[recordOf(form, true)].short}
        </span>
      )}
    </div>
  );
}

/**
 * Portrait Grid tile (EdenForge 2.0). The art button toggles ownership; the name opens the details and the star
 * records Stellar Awakening, all sibling buttons, never nested. Read-only snapshots keep a non-interactive art
 * area and the details button. Motion is limited to the tile that was just pressed.
 */
export function PortraitTile({
  form,
  progress,
  portraitSrc,
  fallbackSrc,
  actions,
}: {
  form: Form;
  progress?: FormProgress;
  portraitSrc: string | null;
  fallbackSrc?: string | null;
  actions: FormActions;
}) {
  const owned = progress?.owned ?? false;
  const awakened = owned && progress?.stellar === true;
  const availability = awakeningOf(form.stellar);
  const label = labelFor(form);
  const alter = form.style.startsWith("AC");
  const element = elementOf(form);
  const key = elementKey(element);
  const rank = form.rarities?.length ? Math.max(...form.rarities) : undefined;
  const [ownPresses, pressOwn] = usePress();
  const [awakenPresses, pressAwaken] = usePress();
  const art = (
    <span
      data-art={form.id}
      className="relative block aspect-[4/5] w-full bg-transparent"
    >
      <PortraitArt
        name={form.name}
        element={element}
        src={portraitSrc}
        fallbackSrc={fallbackSrc}
        stage
        initialSize={38}
        glyphSize={18}
        glyphPosition="middle"
        dim={!owned}
        frameOpacity={0}
        objectY={36}
        className="absolute inset-0 aspect-auto h-full rounded-none"
      />
      {awakened && awakenPresses > 0 && (
        <span
          key={awakenPresses}
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-[-10%] left-[-20%] w-[70%] mix-blend-screen motion-reduce:hidden"
          style={{
            background:
              "linear-gradient(100deg,transparent 20%,rgba(255,240,200,.9) 50%,transparent 80%)",
            animation: "ef-shine 900ms cubic-bezier(.35,.6,.2,1) both",
          }}
        />
      )}
      {style(form.style) && (
        <StyleBadge
          style={form.style}
          label={styleLabels[form.style]}
          className="absolute left-[7px] top-[7px] h-5 shadow-[0_2px_6px_rgba(0,0,0,.2)]"
        />
      )}
      {rank !== undefined && (
        <span
          title="Highest rank in the catalog"
          className="absolute right-[7px] top-[7px] inline-flex h-5 items-center rounded-full bg-plate px-1.5 font-sans text-[11px] font-semibold tabular-nums text-gold-ink"
        >
          {rank}★
        </span>
      )}
      {owned && ownPresses > 0 && (
        <span
          key={"ring" + ownPresses}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[-12px] left-[-12px] size-[56px] animate-ef-ring rounded-full border-2 border-owned motion-reduce:hidden"
        />
      )}
      <span
        key={ownPresses}
        aria-hidden="true"
        className={cn(
          "absolute bottom-[7px] left-[7px] grid size-7 place-items-center rounded-full shadow-[0_2px_6px_rgba(0,0,0,.22)]",
          owned
            ? "border-2 border-surface bg-owned text-on-owned"
            : "border-[1.5px] border-dashed border-missing-border bg-plate text-missing-ink",
          ownPresses > 0 && owned && "animate-ef-seal",
        )}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={owned ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14"} />
        </svg>
      </span>
    </span>
  );
  const frame = cn("relative block w-full p-0 text-left");
  const unknown = availability === "unknown" && !awakened;
  return (
    <div
      className={cn(
        "ef-lift relative flex min-w-0 flex-col rounded-lg p-[1.5px] shadow-ef-2 motion-reduce:!transition-none",
        awakened && availability === "available"
          ? "bg-[linear-gradient(140deg,#F6E7B4_0%,#C9A55E_26%,#FFF4D2_48%,#B08A42_72%,#EBD28F_100%)] shadow-[0_0_18px_rgba(227,203,143,.55)]"
          : owned
            ? "bg-border-deco"
            : "bg-border",
      )}
      data-el-frame={key}
      data-tile={form.id}
    >
      {awakened && awakenPresses > 0 && (
        <span
          key={awakenPresses}
          aria-hidden="true"
          className="pointer-events-none absolute -inset-[7px] rounded-[calc(var(--ef-r-lg)+7px)] opacity-0 motion-reduce:hidden"
          style={{
            boxShadow:
              "0 0 0 2px rgba(227,203,143,.95),0 0 34px rgba(227,203,143,.85)",
            animation: "ef-halo 1000ms ease-out both",
          }}
        />
      )}
      {/* Keep paint containment inside the frame so lift, shadows, and halos can extend beyond it. */}
      <div className="relative flex min-w-0 flex-col overflow-hidden rounded-[calc(var(--ef-r-lg)-1.5px)] bg-surface [contain-intrinsic-size:auto_170px] [content-visibility:auto]">
        {actions.readOnly ? (
          <div
            role="img"
            aria-label={`${label}: ${stateText(owned, recordOf(form, awakened))}`}
            className={frame}
          >
            {art}
          </div>
        ) : (
          <button
            type="button"
            aria-pressed={owned}
            aria-label={`Ownership for ${label}`}
            onClick={(event) => {
              pressOwn();
              actions.onToggle(form.id);
              if (!owned) {
                const [x, y] = pointOf(event);
                burst(x, y, bursts.owned);
              }
            }}
            className={cn(
              frame,
              "cursor-pointer transition-transform duration-fast active:scale-[0.985] focus-visible:outline-none after:pointer-events-none after:absolute after:inset-[3px] after:z-10 after:rounded-[calc(var(--ef-r-lg)-4.5px)] after:border-2 after:border-transparent focus-visible:after:border-[var(--ef-focus)]",
            )}
          >
            {art}
          </button>
        )}
        <div className="flex min-w-0 flex-col gap-px border-t border-border px-2 pb-[7px] pt-1.5 md:px-2.5">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              aria-label={`Details for ${label}`}
              data-details-id={form.id}
              title="Details and progression"
              onClick={() => actions.onDetails(form)}
              className="flex min-h-8 min-w-0 flex-1 items-center gap-[3px] text-left font-serif text-[13.5px] leading-[1.1] text-text hover:text-gold-ink md:text-[16px]"
            >
              <span className="truncate">{form.name}</span>
              <ChevronRight
                size={13}
                aria-hidden="true"
                className="shrink-0 opacity-55 max-md:hidden"
              />
            </button>
            {!actions.readOnly &&
              (availability === "available" || awakened) && (
                <TileStar
                  awakened={awakened}
                  unknown={unknown}
                  label={`Stellar Awakening for ${label}`}
                  unconfirmed={availability !== "available"}
                  onToggle={(event) => {
                    pressAwaken();
                    actions.onAwaken(form.id, !awakened);
                    if (!awakened) {
                      const [x, y] = pointOf(event);
                      burst(x, y, bursts.tileStar);
                    }
                  }}
                />
              )}
            {actions.readOnly && awakened && (
              <span
                className={
                  form.stellar === true ? "text-sa" : "text-unknown-ink"
                }
                title={awakeningRecordText[recordOf(form, true)].label}
              >
                <StarGlyph size={18} filled={form.stellar === true} />
              </span>
            )}
          </div>
          <span className="flex min-w-0 items-center gap-[5px] font-sans text-[11.5px] leading-[1.2] text-text-3 md:text-[12px]">
            <ElementIcon element={key} size={13} />
            <span
              className={cn("truncate", alter && "font-medium text-gold-ink")}
            >
              {alter ? (form.alias ?? "Alter") : styleLabels[form.style]}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

const style = (value: string) => value !== "NS";

function TileStar({
  awakened,
  unknown,
  unconfirmed,
  label,
  onToggle,
}: {
  awakened: boolean;
  unknown: boolean;
  unconfirmed: boolean;
  label: string;
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const [presses, press] = usePress();
  return (
    <button
      type="button"
      aria-label={
        label + (unconfirmed && awakened ? " (recorded, not listed)" : "")
      }
      aria-pressed={awakened}
      onClick={(event) => {
        press();
        onToggle(event);
      }}
      className="-my-1.5 -mr-2 grid size-11 shrink-0 place-items-center max-md:-mr-3 max-md:w-8"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative grid size-[30px] place-items-center rounded-full",
          unknown || (unconfirmed && awakened)
            ? "text-unknown-ink"
            : awakened
              ? "bg-sa-tint text-sa"
              : "text-sa-ink",
        )}
      >
        <StarPop
          presses={presses}
          awakened={awakened && !unconfirmed}
          size={19}
          dashed={unknown || unconfirmed}
        />
      </span>
    </button>
  );
}
