"use client";

import { Info } from "lucide-react";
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
  onAwaken: (id: string, awakened: boolean) => void;
  onDetails: (form: Form) => void;
};

export const elementOf = (form: Form) =>
  form.elements.find((value) => value !== "none") ?? form.elements[0];

export function labelFor(form: Form) {
  const alias =
    form.alias && form.style.startsWith("AC") ? ` (${form.alias})` : "";
  return `${form.name}${alias} · ${styleLabels[form.style]}`;
}
const stateText = (owned: boolean, awakened: boolean) =>
  owned ? (awakened ? "owned, Stellar Awakened" : "owned") : "not owned";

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
        aria-label={`${label}: ${stateText(owned, awakened)}`}
        className={cn(
          "inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-sm border pl-[7px] pr-[9px] font-sans text-[13px] font-bold tracking-[0.02em]",
          owned
            ? "border-owned bg-owned-tint text-owned-ink"
            : "border-border text-missing-ink",
        )}
      >
        <SealGlyph owned={owned} size={14} />
        {styleShort[form.style]}
        {awakened && <StarGlyph size={13} filled className="text-sa" />}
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
      {(availability !== "unavailable" || awakened) && (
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
        <span className="min-w-0 flex-1 truncate font-sans text-[12.5px] font-medium text-text-2">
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
          onClick={() => actions.onDetails(form)}
          className="-mr-1.5 flex h-9 shrink-0 items-center gap-1 rounded-sm px-1.5 font-sans text-[12px] font-semibold text-gold-ink hover:bg-secondary"
        >
          <Info size={13} aria-hidden="true" /> Details
        </button>
      </div>
      {actions.readOnly ? (
        <div className="flex min-h-7 items-center gap-2 font-sans text-[13px] font-semibold">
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
              <StarGlyph size={13} filled className="text-sa" /> Awakened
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
          {availability === "unavailable" && !awakened ? (
            <NoSa />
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
      {availability === "unknown" && !awakened && (
        <span className="-mt-1 font-sans text-[11.5px] font-medium text-unknown-ink">
          Eligibility unconfirmed
        </span>
      )}
    </div>
  );
}

/**
 * Portrait Grid tile. The whole tile toggles ownership; the star and the details button are sibling buttons,
 * never nested inside it. Read-only snapshots keep a non-interactive tile and the details button.
 */
export function PortraitTile({
  form,
  progress,
  portraitSrc,
  actions,
}: {
  form: Form;
  progress?: FormProgress;
  portraitSrc: string | null;
  actions: FormActions;
}) {
  const owned = progress?.owned ?? false;
  const awakened = owned && progress?.stellar === true;
  const availability = awakeningOf(form.stellar);
  const label = labelFor(form);
  const alter = form.style.startsWith("AC");
  const element = elementOf(form);
  const tileSize = "text-[13.5px] sm:text-[14.5px]";
  const art = (
    <span className="relative block aspect-[4/5] w-full bg-transparent">
      <PortraitArt
        name={form.name}
        element={element}
        src={portraitSrc}
        initialSize={38}
        glyphSize={18}
        glyphPosition="middle"
        dim={!owned}
        frameOpacity={owned ? 0.9 : 0.35}
        objectY={15}
        className="absolute inset-0 aspect-auto h-full rounded-none"
      />
      <span
        aria-hidden="true"
        className={cn(
          "absolute left-[7px] top-[7px] grid size-[22px] place-items-center rounded-full border-[1.5px]",
          owned
            ? "border-owned bg-owned"
            : "border-dashed border-missing-border",
        )}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--ef-on-owned)"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ opacity: owned ? 1 : 0 }}
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
      <StyleBadge
        style={form.style}
        label={styleLabels[form.style]}
        className="absolute right-[7px] top-[7px]"
      />
      <span
        className={cn(
          "absolute inset-x-0 bottom-0 flex flex-col gap-px border-t border-border bg-plate py-[7px] pl-[9px]",
          actions.readOnly ? "pr-2.5" : "pr-11",
        )}
      >
        <span
          className={cn(
            "truncate font-serif font-semibold leading-[1.15] text-text",
            tileSize,
          )}
        >
          {form.name}
        </span>
        <span
          className={cn(
            "min-h-3.5 truncate font-sans text-[11.5px] font-medium leading-[1.2]",
            alter ? "font-serif italic text-gold-ink" : "text-text-2",
          )}
        >
          {alter ? (form.alias ?? "Alter") : ""}
        </span>
      </span>
    </span>
  );
  const frame = cn(
    "relative block w-full overflow-hidden rounded-md border bg-surface p-0 text-left shadow-ef-1",
    owned ? "border-border-deco" : "border-border",
  );
  return (
    <div className="relative min-w-0">
      {actions.readOnly ? (
        <div
          role="img"
          aria-label={`${label}: ${stateText(owned, awakened)}`}
          className={frame}
        >
          {art}
          {awakened && (
            <span className="absolute bottom-[7px] right-[9px] text-sa">
              <StarGlyph size={16} filled />
            </span>
          )}
        </div>
      ) : (
        <>
          <button
            type="button"
            aria-pressed={owned}
            aria-label={`Ownership for ${label}`}
            onClick={() => actions.onToggle(form.id)}
            className={cn(
              frame,
              "cursor-pointer transition-[border-color,transform] duration-fast active:scale-[0.97]",
            )}
          >
            {art}
          </button>
          {(availability !== "unavailable" || awakened) && (
            <TileStar
              awakened={awakened}
              unknown={availability === "unknown" && !awakened}
              label={`Stellar Awakening for ${label}`}
              unconfirmed={availability === "unknown"}
              onToggle={() => actions.onAwaken(form.id, !awakened)}
            />
          )}
        </>
      )}
      <button
        type="button"
        aria-label={`Details for ${label}`}
        title="Details and progression"
        onClick={() => actions.onDetails(form)}
        className="absolute left-0 top-[30px] grid size-11 place-items-center"
      >
        <span className="grid size-6 place-items-center rounded-full bg-plate text-text-2">
          <Info size={14} aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}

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
  onToggle: () => void;
}) {
  const [presses, press] = usePress();
  return (
    <button
      type="button"
      aria-label={label + (unconfirmed ? " (eligibility not confirmed)" : "")}
      aria-pressed={awakened}
      onClick={() => {
        press();
        onToggle();
      }}
      className="absolute bottom-px right-px grid size-11 place-items-center"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative grid size-[30px] place-items-center rounded-full",
          awakened
            ? "bg-sa-tint text-sa"
            : unknown
              ? "text-unknown-ink"
              : "text-sa-ink",
        )}
      >
        <StarPop
          presses={presses}
          awakened={awakened}
          size={19}
          dashed={unknown}
        />
      </span>
    </button>
  );
}
