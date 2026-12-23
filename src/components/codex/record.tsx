"use client";

import { memo, useId } from "react";
import { count } from "../../lib/plural";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/cn";
import type { Form } from "../../features/catalog/schema";
import type { Identity } from "../../features/collection/identities";
import type { FormProgress } from "../../features/collection/model";
import {
  AlignmentIcon,
  ElementIcon,
  WeaponIcon,
  elementKey,
  elementLabels,
  titleCase,
  weaponName,
} from "../icons";
import { Badge } from "../ui/feedback";
import { FormCard, FormChip, elementOf, type FormActions } from "./forms";
import { CrestMandala, crestBackground, PortraitArt } from "./portrait";

/** The boxes of a card, shared with its loading placeholder. */
export const recordCard = {
  frame:
    "relative grid min-w-0 items-start gap-3 overflow-hidden rounded-[14px] border border-border bg-surface shadow-ef-card",
  comfortable: "grid-cols-1 [align-content:start] p-3 md:p-4",
  backdrop:
    "pointer-events-none absolute right-0 top-0 h-[200px] w-[200px] max-w-[58%] overflow-hidden md:h-[340px] md:w-[340px] md:max-w-[72%] [@media(prefers-reduced-transparency:reduce)]:hidden",
};

export type RecordProps = {
  identity: Identity;
  /** Forms that match the current filters. Totals always use identity.forms. */
  visible: Form[];
  density: "compact" | "comfortable";
  expanded: boolean;
  onExpand: (id: string) => void;
  progress: Record<string, FormProgress | undefined>;
  points?: number;
  portraitSrc: string | null;
  /** Each form's own illustration (thumbnail or card), when it has one. */
  portraitOf: (form: Form) => string | null;
  actions: FormActions;
  /** The small rendition, for rows that do not share the backdrop's illustration. */
  thumbnailOf: (form: Form) => string | null;
  /** "lead" or "eager" for the records on the first screen, so their art is not deferred. */
  load?: "lazy" | "eager" | "lead";
};

/**
 * Character art in the top-right corner of a comfortable card, fading toward the name and into the card below. It
 * reuses the card rendition the form rows already load, so it costs no extra download; it is decorative (empty alt,
 * no pointer events) and sits under the content. Gradients over the image, not a mask, do the fades.
 */
function CardBackdrop({
  src,
  dim,
  load,
}: {
  src: string;
  dim: boolean;
  load: "lazy" | "eager" | "lead";
}) {
  return (
    <span aria-hidden="true" className={recordCard.backdrop}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        loading={load === "lazy" ? "lazy" : "eager"}
        fetchPriority={load === "lead" ? "high" : undefined}
        decoding="async"
        draggable={false}
        className={`absolute inset-0 size-full object-cover object-[50%_8%] ${dim ? "opacity-[.2] grayscale" : "opacity-[.8] dark:opacity-[.7]"}`}
      />
      <span className="absolute inset-0 bg-gradient-to-r from-surface via-transparent to-transparent" />
      <span className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-surface to-transparent" />
    </span>
  );
}

/** Stands where the art would be for a character whose illustration is not available yet. */
function PlaceholderBackdrop({ element }: { element: string }) {
  return (
    <span aria-hidden="true" className={recordCard.backdrop}>
      <span
        className="absolute inset-0 opacity-70"
        style={{ background: crestBackground(element, false) }}
      />
      <CrestMandala className="opacity-60 dark:opacity-70" />
      <span className="absolute inset-0 bg-gradient-to-r from-surface via-transparent to-transparent" />
      <span className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-surface to-transparent" />
    </span>
  );
}

const sameProgress = (a: RecordProps, b: RecordProps) =>
  a.identity.forms.every((form) => a.progress[form.id] === b.progress[form.id]);
const sameForms = (a: Form[], b: Form[]) =>
  a.length === b.length && a.every((form, i) => form === b[i]);

/**
 * One character identity, laid out like the approved Codex record: framed portrait on the left,
 * serif name, ALTER label, alias, metadata, then the playable forms in the right column.
 */
export const CharacterRecord = memo(
  function CharacterRecord({
    identity,
    visible,
    density,
    expanded,
    onExpand,
    progress,
    points,
    portraitSrc,
    portraitOf,
    actions,
    thumbnailOf,
    load = "lazy",
  }: RecordProps) {
    const panel = useId();
    const comfy = density === "comfortable";
    const lead = identity.forms[0];
    const element = elementKey(elementOf(lead));
    const total = identity.forms.length;
    const ownedCount = identity.forms.filter(
      (form) => progress[form.id]?.owned,
    ).length;
    const done = ownedCount === total;
    const lightShadow = identity.forms.find(
      (form) => form.lightShadow,
    )?.lightShadow;
    // Element, weapon and Light/Shadow go in the header only when every form agrees; otherwise each row states its own.
    const sharedTraits = identity.forms.every(
      (form) =>
        elementKey(elementOf(form)) === element &&
        form.weapon === lead.weapon &&
        form.lightShadow === lead.lightShadow,
    );
    const showCards = comfy || expanded;
    const hidden = total - visible.length;
    const alterNote = identity.alter
      ? ` (Alter${identity.alias ? ": " + identity.alias : ""})`
      : "";

    return (
      <article
        id={`identity-${identity.id}`}
        aria-label={`${identity.name}${alterNote}, ${ownedCount} of ${count(total, "form")} owned`}
        className={cn(
          recordCard.frame,
          "[contain-intrinsic-size:auto_96px] [content-visibility:auto]",
          comfy
            ? recordCard.comfortable
            : "grid-cols-[var(--pw)_minmax(0,1fr)] p-2.5 [--pw:64px] md:p-3 md:[--pw:84px]",
        )}
      >
        {comfy &&
          (portraitSrc ? (
            <CardBackdrop
              src={portraitSrc}
              dim={ownedCount === 0}
              load={load}
            />
          ) : (
            <PlaceholderBackdrop element={element} />
          ))}
        {!comfy && (
          <PortraitArt
            name={identity.name}
            element={element}
            src={portraitSrc}
            stage
            objectY={30}
            initialSize={24}
            glyphSize={14}
            dim={ownedCount === 0}
            className="min-[640px]:row-span-2"
            frameOpacity={0}
          />
        )}
        <div className="relative flex min-w-0 flex-col gap-1">
          <div className="flex min-h-7 min-w-0 items-center gap-2">
            <h3
              className={cn(
                "min-w-0 truncate font-serif leading-[1.15] text-text",
                comfy ? "text-[20px] md:text-[22px]" : "text-[18px]",
              )}
              title={identity.name}
            >
              {identity.name}
            </h3>
            {identity.alter && (
              <Badge className="whitespace-nowrap">ALTER</Badge>
            )}
            <span
              className={cn(
                "ml-auto shrink-0 font-sans text-[13px] font-semibold tabular-nums",
                done ? "text-owned-ink" : "text-text-3",
              )}
            >
              {ownedCount}/{total}
            </span>
            {!comfy && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`${panel}-forms`}
                aria-label={`Show details for ${identity.name}`}
                onClick={() => onExpand(identity.id)}
                className="-my-2 -mr-2.5 grid size-11 shrink-0 place-items-center rounded-sm text-text-2 hover:bg-secondary"
              >
                <ChevronDown
                  size={18}
                  strokeWidth={2}
                  aria-hidden="true"
                  className={cn(
                    "transition-transform duration-base ease-standard",
                    expanded && "rotate-180",
                  )}
                />
              </button>
            )}
          </div>
          {identity.alter && identity.alias && (
            <span className="-mt-[3px] truncate font-sans text-[14px] font-medium tracking-[0.01em] text-gold-ink">
              {identity.alias}
            </span>
          )}
          <span className="flex items-center gap-1.5 overflow-hidden whitespace-nowrap font-sans text-[13px] font-medium text-text-2">
            {sharedTraits && (
              <>
                <ElementIcon element={element} size={14} />
                {elementLabels[element]}
              </>
            )}
            {sharedTraits && lead.weapon && (
              <>
                <span aria-hidden="true" className="text-text-3">
                  ·
                </span>
                <WeaponIcon weapon={lead.weapon} size={14} />
                {weaponName(lead.weapon)}
              </>
            )}
            {lightShadow && (sharedTraits || points !== undefined) && (
              <>
                {sharedTraits && (
                  <span aria-hidden="true" className="text-text-3">
                    ·
                  </span>
                )}
                <span
                  className="inline-flex items-center gap-1.5 text-gold-ink"
                  title={titleCase(lightShadow)}
                >
                  <AlignmentIcon alignment={lightShadow} size={14} />
                  {points === undefined ? (
                    <span className="sr-only">{titleCase(lightShadow)}</span>
                  ) : (
                    `${titleCase(lightShadow)} ${points}`
                  )}
                </span>
              </>
            )}
          </span>
          {!showCards && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {visible.map((form) => (
                <FormChip
                  key={form.id}
                  form={form}
                  progress={progress[form.id]}
                  actions={actions}
                />
              ))}
            </div>
          )}
          {hidden > 0 && (
            <span className="mt-1 font-sans text-[12.5px] text-text-3">
              {hidden} more {hidden === 1 ? "form" : "forms"} hidden by filters
            </span>
          )}
        </div>
        {showCards && (
          <div
            id={`${panel}-forms`}
            className={cn(
              "relative grid grid-cols-1 items-start gap-2",
              !comfy &&
                "col-span-2 max-w-[720px] min-[640px]:col-span-1 min-[640px]:col-start-2 min-[640px]:-mt-1",
              !comfy && "animate-ef-fade",
            )}
          >
            {visible.map((form) => (
              <FormCard
                key={form.id}
                form={form}
                progress={progress[form.id]}
                actions={actions}
                art={
                  comfy
                    ? portraitOf(form) === portraitSrc
                      ? portraitSrc
                      : thumbnailOf(form)
                    : total > 1 && portraitOf(form) !== portraitSrc
                      ? portraitOf(form)
                      : null
                }
                withArt={comfy}
                load={load}
                traitsInHeader={sharedTraits}
              />
            ))}
          </div>
        )}
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-0.5 bg-linear-to-r from-owned to-border-deco transition-[width] duration-slower ease-standard"
          style={{ width: `${(ownedCount / total) * 100}%` }}
        />
      </article>
    );
  },
  (a, b) =>
    a.identity === b.identity &&
    a.density === b.density &&
    a.expanded === b.expanded &&
    a.points === b.points &&
    a.portraitSrc === b.portraitSrc &&
    a.portraitOf === b.portraitOf &&
    a.actions === b.actions &&
    a.thumbnailOf === b.thumbnailOf &&
    a.load === b.load &&
    a.onExpand === b.onExpand &&
    sameForms(a.visible, b.visible) &&
    sameProgress(a, b),
);
