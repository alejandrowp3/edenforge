"use client";

import {
  awakeningRecord,
  awakeningRecordText,
  type AwakeningRecord,
} from "../../features/collection/awakening";
import { burst, bursts, pointOf, reducedMotion } from "../../lib/fx";

import { Info, Plus, Check, SunMoon } from "lucide-react";
import { cn } from "../../lib/cn";
import { styleLabels, type Form } from "../../features/catalog/schema";
import type { FormProgress } from "../../features/collection/model";
import {
  ElementIcon,
  AlignmentIcon,
  SealGlyph,
  StarGlyph,
  WeaponIcon,
  elementKey,
  elementLabels,
  weaponName,
} from "../icons";
import {
  AwakenButton,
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
import { CrestMandala, PortraitArt } from "./portrait";

export type FormActions = {
  readOnly: boolean;
  onToggle: (id: string) => boolean;
  onAwaken: (id: string, awakened: boolean) => boolean;
  onDetails: (form: Form, opener: HTMLButtonElement) => void;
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
          "inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-sm border pl-[7px] pr-[9px] font-serif text-[13.5px] font-semibold tracking-[0.02em]",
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

/**
 * Where everything in a form row goes; the loading placeholder uses the same boxes, so the two cannot drift apart.
 * Details never takes room from the name. Widest: on the row's middle line, beside the buttons it belongs with. Wide: a
 * third line under the name and the stars, starting where they start. Narrow, with the buttons below: it closes the
 * stars' line, flush with their right edge.
 */
export const formCard = {
  frame: "@container min-w-0 rounded-md border p-2.5",
  row: "flex min-w-0 flex-col gap-2.5 @[520px]:flex-row @[520px]:items-center @[520px]:gap-3",
  about: "flex min-w-0 flex-1 gap-2.5 @[520px]:items-center",
  art: "h-[92px] w-[72px] shrink-0 rounded-sm @[520px]:h-[120px] @[520px]:w-[92px]",
  body: "grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] content-start items-center gap-x-2 gap-y-2.5 @[520px]:gap-y-1.5 @[700px]:gap-y-2.5",
  name: "col-span-2 flex min-w-0 items-center gap-2 @[700px]:col-span-1 @[700px]:has-[+:empty]:row-span-2",
  rarity:
    "flex min-h-7 min-w-0 items-center @[520px]:col-span-2 @[520px]:empty:hidden @[700px]:col-span-1 @[700px]:col-start-1",
  details:
    "-my-2 -mr-1.5 flex h-11 shrink-0 items-center gap-1.5 px-1.5 font-serif text-[13px] font-semibold @[520px]:-ml-1.5 @[520px]:mr-0 @[520px]:justify-self-start @[520px]:text-[14px] @[700px]:col-start-2 @[700px]:row-span-2 @[700px]:row-start-1 @[700px]:mx-0 @[700px]:my-0 @[700px]:px-2.5",
  actions: "flex min-w-0 flex-col gap-2 @[520px]:w-[300px] @[520px]:shrink-0",
  buttons:
    "grid grid-cols-2 gap-1.5 [&>:only-child]:col-span-2 @[520px]:[&>:only-child]:col-span-1",
};

/** Comfortable record control: a full form card with two full-width buttons. */
export function FormCard({
  form,
  progress,
  actions,
  art,
  withArt = false,
  load = "lazy",
  traitsInHeader = false,
}: {
  form: Form;
  progress?: FormProgress;
  actions: FormActions;
  /** Every row carries an image; a form without one gets an initial tile so the rows still line up. */
  withArt?: boolean;
  load?: "lazy" | "eager" | "lead";
  /** The card header already states the element, weapon and Light/Shadow every form shares, so rows leave them out. */
  traitsInHeader?: boolean;
  /** This form's own illustration, when it has one that differs from the identity's main portrait. */
  art?: string | null;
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
        formCard.frame,
        "transition-[background-color,border-color] duration-fast",
        withArt
          ? // Frosted rows over the card's character art: a lifted surface for what you own, a flat one for the
            // rest. The buttons say "owned"; the row does not repeat it in colour.
            owned
            ? "border-border bg-raised/60 shadow-ef-1"
            : "border-border/50 bg-surface/55"
          : owned
            ? "border-border bg-raised shadow-ef-1"
            : "border-border bg-surface",
      )}
    >
      <div className={formCard.row}>
        <div className={formCard.about}>
          {!art && withArt && (
            <div
              aria-hidden="true"
              className={cn(
                formCard.art,
                "relative grid place-items-center overflow-hidden bg-secondary font-serif text-[24px] text-text-3",
              )}
            >
              <CrestMandala className="opacity-50" />
              <span className="relative">{form.name.slice(0, 1)}</span>
            </div>
          )}
          {art && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={art}
              alt=""
              loading={load === "lazy" ? "lazy" : "eager"}
              decoding="async"
              className={cn(
                formCard.art,
                "bg-secondary object-cover object-top",
              )}
            />
          )}
          <div className={formCard.body}>
            <div className={formCard.name}>
              <StyleBadge style={form.style} label={styleLabels[form.style]} />
              <span className="min-w-0 flex-1 truncate font-sans text-[13.5px] font-medium text-text font-stretch-normal">
                {styleLabels[form.style]}
              </span>
              {!traitsInHeader && (
                <span title={elementLabels[element]} className="flex">
                  <ElementIcon element={element} size={15} />
                </span>
              )}
              {!traitsInHeader && form.weapon && (
                <span
                  title={weaponName(form.weapon)}
                  className="flex text-text-2"
                >
                  <WeaponIcon weapon={form.weapon} size={15} />
                </span>
              )}
              {!traitsInHeader && form.lightShadow && (
                <span
                  title={form.lightShadow === "light" ? "Light" : "Shadow"}
                  className="flex text-text-3"
                >
                  <AlignmentIcon alignment={form.lightShadow} size={14} />
                </span>
              )}
            </div>
            <div className={formCard.rarity}>
              <RarityStars
                observed={form.rarities}
                recorded={owned ? progress?.rarity : undefined}
              />
            </div>
            <button
              type="button"
              aria-label={`Details for ${label}`}
              data-details-id={form.id}
              onClick={(event) => actions.onDetails(form, event.currentTarget)}
              className={cn(
                formCard.details,
                "rounded-sm text-gold-ink hover:bg-secondary",
              )}
            >
              <Info size={14} aria-hidden="true" /> Details
            </button>
          </div>
        </div>
        <div className={formCard.actions}>
          {actions.readOnly ? (
            <div className="flex min-h-7 items-center gap-2 font-serif text-[13.5px] font-semibold">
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
            <div className={formCard.buttons}>
              <OwnershipButton
                owned={owned}
                label={`Ownership for ${label}`}
                onToggle={() => actions.onToggle(form.id)}
              />
              {(availability === "available" || awakened) && (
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
      </div>
    </div>
  );
}

let pendingReflection: number | undefined;
// Only the pointed print receives coordinates. CSS owns the transient layers.
function reflect(event: React.PointerEvent<HTMLElement>) {
  if (
    event.pointerType !== "mouse" ||
    reducedMotion() ||
    !window.matchMedia("(hover: hover) and (pointer: fine)").matches
  )
    return;
  const tile = event.currentTarget;
  const { clientX, clientY } = event;
  if (pendingReflection !== undefined) cancelAnimationFrame(pendingReflection);
  pendingReflection = requestAnimationFrame(() => {
    pendingReflection = undefined;
    if (!tile.isConnected || !tile.matches(":hover")) return;
    const glint = tile.querySelector<HTMLElement>(".ef-glint");
    if (!glint) return;
    // Read the glint's own containing box (the inspect face) and write only the glint: nothing else is restyled.
    const bounds = (glint.offsetParent ?? tile).getBoundingClientRect();
    glint.style.translate = `${clientX - bounds.left - 80}px ${clientY - bounds.top - 80}px`;
  });
}
/** Light or Shadow points recorded for the form's identity (shared by NS/AS/ES; an Alter has its own). Rendered only
 *  for a recorded value, so 0 is shown and an absent record shows nothing. */
function PointsMark({ form, points }: { form: Form; points: number }) {
  return (
    <span className="ef-points" data-alignment={form.lightShadow ?? "unknown"}>
      {form.lightShadow ? (
        <AlignmentIcon alignment={form.lightShadow} size={12} />
      ) : (
        <SunMoon size={12} aria-hidden />
      )}
      {points}
    </span>
  );
}

export function PortraitTile({
  form,
  progress,
  points,
  portraitSrc,
  fallbackSrc,
  confirmed,
  actions,
  load,
}: {
  form: Form;
  /** Loading priority of the portrait: see PortraitArt. */
  load?: "lazy" | "eager" | "lead";
  progress?: FormProgress;
  /** Recorded and shareable points of the identity; undefined when unrecorded or not shared. */
  points?: number;
  portraitSrc: string | null;
  fallbackSrc?: string | null;
  confirmed: boolean;
  actions: FormActions;
}) {
  const owned = progress?.owned ?? false;
  const awakened = owned && progress?.stellar === true;
  const availability = awakeningOf(form.stellar);
  const label = labelFor(form);
  const alter = form.style.startsWith("AC");
  const element = elementOf(form);
  const key = elementKey(element);
  const [presses, press] = usePress();
  const foil = confirmed && awakened && availability === "available";
  const subtitle = alter ? (form.alias ?? "Alter") : styleLabels[form.style];
  return (
    <article
      className="ef-print"
      onPointerMove={reflect}
      data-tile={form.id}
      data-foil={foil || undefined}
      style={
        {
          "--element": "var(--ef-el-" + key + "-fill)",
          "--ink": "var(--ef-el-" + key + ")",
        } as React.CSSProperties
      }
    >
      <button
        type="button"
        className="ef-inspect"
        aria-label={
          "Details for " +
          label +
          (points === undefined
            ? ""
            : ` · ${form.lightShadow === "shadow" ? "Shadow" : form.lightShadow === "light" ? "Light" : "Light / Shadow"} points ${points}`)
        }
        data-details-id={form.id}
        onClick={(event) => actions.onDetails(form, event.currentTarget)}
      >
        <span className="ef-illustration" data-art={form.id} data-owned={owned}>
          <PortraitArt
            name={form.name}
            element={element}
            src={portraitSrc}
            fallbackSrc={fallbackSrc}
            load={load}
            stage
            initialSize={44}
            glyphSize={22}
            glyphPosition="middle"
            frameOpacity={0}
            className="absolute inset-0 aspect-auto h-full rounded-none"
          />
          <span className="ef-ribbon">{styleShort[form.style]}</span>
        </span>
        <span className="ef-caption">
          <span className="font-serif text-[18px] leading-tight">
            {form.name}
          </span>
          <span
            className="flex items-center gap-1 font-sans text-[13px] leading-tight text-text-2 font-stretch-normal"
            data-points={points === undefined ? undefined : ""}
          >
            <ElementIcon element={key} size={14} />
            <span className="min-w-0 truncate">
              {alter ? subtitle : subtitle.replace(/ Style$/, "")}
              {/* A narrow card with points drops the word, which the ribbon on the art already implies. */}
              {!alter && subtitle.endsWith(" Style") && (
                <span className="ef-style-word"> Style</span>
              )}
            </span>
            {points !== undefined && <PointsMark form={form} points={points} />}
          </span>
        </span>
        <span className="ef-glint" aria-hidden="true" />
      </button>
      {actions.readOnly ? (
        <span
          role="img"
          aria-label={stateText(owned, recordOf(form, awakened))}
          className="ef-seal"
          data-owned={owned}
        >
          {owned ? (
            <Check size={17} aria-hidden />
          ) : (
            <Plus size={17} aria-hidden />
          )}
        </span>
      ) : (
        <button
          type="button"
          aria-label={"Ownership for " + label}
          aria-pressed={owned}
          className="ef-stamp"
          onClick={(event) => {
            if (!actions.onToggle(form.id)) return;
            press();
            if (!owned) {
              const [x, y] = pointOf(event);
              burst(x, y, bursts.owned);
            }
          }}
        >
          <span
            key={presses}
            className={cn("ef-seal", presses > 0 && owned && "animate-ef-seal")}
            data-owned={owned}
          >
            {owned ? (
              <Check size={17} aria-hidden />
            ) : (
              <Plus size={17} aria-hidden />
            )}
          </span>
        </button>
      )}
      <CollectionStar
        form={form}
        stellar={owned ? progress?.stellar : undefined}
        actions={actions}
        className="ef-tile-star"
      />
    </article>
  );
}

/** Shared by portrait and index rows. Missing shared data has no marker. */
export function CollectionStar({
  form,
  stellar,
  actions,
  className,
}: {
  form: Form;
  stellar?: boolean;
  actions: FormActions;
  className?: string;
}) {
  const [presses, press] = usePress();
  const awakened = stellar === true;
  const unconfirmed = form.stellar !== true;
  const state = awakeningRecordText[recordOf(form, awakened)].label;
  if (actions.readOnly) {
    if (stellar === undefined) return null;
    return (
      <span
        className={cn(
          "grid size-11 shrink-0 place-items-center text-sa-ink",
          className,
        )}
        role="img"
        aria-label={state}
        title={state}
      >
        <StarGlyph
          size={18}
          filled={awakened && !unconfirmed}
          dashed={awakened && unconfirmed}
        />
      </span>
    );
  }
  if (unconfirmed && !awakened) return null;
  return (
    <button
      type="button"
      aria-label={
        "Stellar Awakening for " +
        labelFor(form) +
        (unconfirmed ? " · " + state : "")
      }
      aria-pressed={awakened}
      onClick={(event) => {
        if (!actions.onAwaken(form.id, !awakened)) return;
        press();
        if (!awakened) {
          const [x, y] = pointOf(event);
          burst(x, y, bursts.tileStar);
        }
      }}
      className={cn("grid size-11 shrink-0 place-items-center", className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative grid size-[30px] place-items-center rounded-full",
          unconfirmed
            ? "text-unknown-ink"
            : awakened
              ? "border border-border-deco text-sa-ink"
              : "text-text-2",
        )}
      >
        <StarPop
          presses={presses}
          awakened={awakened && !unconfirmed}
          size={19}
          dashed={unconfirmed}
        />
      </span>
    </button>
  );
}
