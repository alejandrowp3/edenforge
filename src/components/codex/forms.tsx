"use client";

import { Eclipse, Info, Sun } from "lucide-react";
import { cn } from "../../lib/cn";
import { styleLabels, type Form } from "../../features/catalog/schema";
import type { FormProgress } from "../../features/collection/model";
import {
  SealGlyph,
  StarGlyph,
  ElementLabel,
  WeaponIcon,
  titleCase,
  weaponLabels,
} from "../icons";
import { IconButton } from "../ui/button";
import {
  AwakeningToggle,
  OwnershipToggle,
  RarityStars,
  StyleBadge,
  awakeningOf,
} from "./controls";
import { FramedPortrait } from "./portrait";

export type FormActions = {
  readOnly: boolean;
  onToggle: (id: string) => void;
  onAwaken: (id: string, awakened: boolean) => void;
  onDetails: (form: Form) => void;
};

export const elementOf = (form: Form) =>
  form.elements.find((value) => value !== "none") ?? form.elements[0];

function labelFor(form: Form) {
  const alias =
    form.alias && form.style.startsWith("AC") ? ` (${form.alias})` : "";
  return `${form.name}${alias} · ${styleLabels[form.style]}`;
}

function stateText(owned: boolean, awakened: boolean) {
  return owned ? (awakened ? "owned, Stellar Awakened" : "owned") : "not owned";
}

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
  const label = labelFor(form);
  if (actions.readOnly) {
    return (
      <span
        role="img"
        aria-label={`${label}: ${stateText(owned, awakened)}`}
        className={cn(
          "inline-flex min-h-9 items-center gap-1.5 rounded-md border-[1.5px] px-2.5 font-sans text-badge font-bold tracking-[0.04em]",
          owned
            ? "border-owned bg-owned-tint text-owned-ink"
            : "border-dashed border-missing-border text-missing-ink",
        )}
      >
        <SealGlyph owned={owned} size={16} />
        {form.style}
        {awakened && <StarGlyph size={14} filled className="text-sa-ink" />}
      </span>
    );
  }
  return (
    <div role="group" aria-label={label} className="inline-flex">
      <OwnershipToggle
        variant="chip"
        owned={owned}
        badge={form.style}
        label={`Ownership for ${label}`}
        onToggle={() => actions.onToggle(form.id)}
        className={
          awakeningOf(form.stellar) === "unavailable" && !awakened
            ? "rounded-md border-r-[1.5px]"
            : undefined
        }
      />
      <AwakeningToggle
        variant="chip"
        awakened={awakened}
        availability={awakeningOf(form.stellar)}
        label={`Stellar Awakening for ${label}`}
        onToggle={() => actions.onAwaken(form.id, !awakened)}
      />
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
  const label = labelFor(form);
  const element = elementOf(form);
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex flex-col gap-2.5 rounded-lg border bg-surface p-3 shadow-ef-1",
        owned ? "border-owned" : "border-border",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StyleBadge style={form.style} label={styleLabels[form.style]} />
            <span className="truncate font-sans text-small font-semibold text-text">
              {styleLabels[form.style]}
            </span>
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-meta text-text-2">
            <ElementLabel element={element ?? "unknown"} size={13} />
            {form.weapon && (
              <span className="inline-flex items-center gap-1">
                <WeaponIcon weapon={form.weapon} size={13} />
                {weaponLabels[form.weapon] ?? titleCase(form.weapon)}
              </span>
            )}
            {form.lightShadow && (
              <span className="inline-flex items-center gap-1">
                {form.lightShadow === "light" ? (
                  <Sun size={13} aria-hidden="true" />
                ) : (
                  <Eclipse size={13} aria-hidden="true" />
                )}
                {titleCase(form.lightShadow)}
              </span>
            )}
          </p>
        </div>
        <IconButton
          label={`Details for ${label}`}
          onClick={() => actions.onDetails(form)}
          className="-mr-2 -mt-2 size-11"
        >
          <Info size={17} />
        </IconButton>
      </div>
      <RarityStars
        observed={form.rarities}
        recorded={owned ? progress?.rarity : undefined}
      />
      {actions.readOnly ? (
        <p className="flex items-center gap-2 font-sans text-label font-semibold">
          <SealGlyph owned={owned} size={18} />
          <span className={owned ? "text-owned-ink" : "text-missing-ink"}>
            {owned ? "Owned" : "Not owned"}
          </span>
          {awakened && (
            <span className="inline-flex items-center gap-1 text-sa-ink">
              <StarGlyph size={14} filled /> Awakened
            </span>
          )}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <OwnershipToggle
            owned={owned}
            label={`Ownership for ${label}`}
            onToggle={() => actions.onToggle(form.id)}
          />
          {awakeningOf(form.stellar) === "unavailable" && !awakened ? (
            <AwakeningToggle
              awakened={false}
              availability="unavailable"
              label=""
              onToggle={() => {}}
            />
          ) : (
            <AwakeningToggle
              awakened={awakened}
              availability={awakeningOf(form.stellar)}
              label={`Stellar Awakening for ${label}`}
              onToggle={() => actions.onAwaken(form.id, !awakened)}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Portrait Grid tile. The whole tile toggles ownership; the star is a sibling button, never nested inside it.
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
  const label = labelFor(form);
  const alter = form.style.startsWith("AC");
  const element = elementOf(form);
  const body = (
    <>
      <FramedPortrait
        name={form.name}
        element={element}
        src={portraitSrc}
        grayscale={!owned}
        className="w-full rounded-none border-0 p-0 shadow-none"
      />
      <span className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 bg-plate px-2 pb-1.5 pt-1 pr-12 text-left">
        <span className="truncate font-serif text-name-sm font-semibold text-text">
          {form.name}
        </span>
        <span className="flex items-center gap-1">
          <StyleBadge style={form.style} label={styleLabels[form.style]} />
          {alter && form.alias && (
            <span className="truncate font-serif text-caption italic text-text-2">
              {form.alias}
            </span>
          )}
        </span>
      </span>
      <span className="absolute left-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-plate">
        <SealGlyph owned={owned} size={18} />
      </span>
    </>
  );
  const frame = cn(
    "relative block w-full overflow-hidden rounded-lg border-[1.5px] bg-surface",
    owned ? "border-owned" : "border-dashed border-missing-border",
  );
  if (actions.readOnly) {
    return (
      <div
        role="img"
        aria-label={`${label}: ${stateText(owned, awakened)}`}
        className={frame}
      >
        {body}
        {awakened && (
          <span className="absolute bottom-1.5 right-1.5 grid size-8 place-items-center rounded-full bg-sa text-on-sa">
            <StarGlyph size={18} filled />
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="relative">
      <button
        type="button"
        aria-pressed={owned}
        aria-label={`Ownership for ${label}`}
        onClick={() => actions.onToggle(form.id)}
        className={cn(
          frame,
          "text-left transition-transform duration-instant ease-out active:scale-[0.98]",
        )}
      >
        {body}
      </button>
      <div className="absolute bottom-0 right-0">
        <AwakeningToggle
          variant="corner"
          awakened={awakened}
          availability={awakeningOf(form.stellar)}
          label={`Stellar Awakening for ${label}`}
          onToggle={() => actions.onAwaken(form.id, !awakened)}
        />
      </div>
      <IconButton
        label={`Details for ${label}`}
        onClick={() => actions.onDetails(form)}
        className="absolute right-0 top-0 size-11 text-text-2 [&>svg]:rounded-full [&>svg]:bg-plate [&>svg]:p-1 [&>svg]:size-7"
      >
        <Info size={16} />
      </IconButton>
    </div>
  );
}
