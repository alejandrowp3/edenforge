"use client";

import { memo, useId } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/cn";
import { t } from "../../lib/motion";
import type { Form } from "../../features/catalog/schema";
import type { Identity } from "../../features/collection/identities";
import type { FormProgress } from "../../features/collection/model";
import {
  ElementIcon,
  WeaponIcon,
  elementKey,
  elementLabels,
  titleCase,
  weaponName,
} from "../icons";
import { Badge } from "../ui/feedback";
import { FormCard, FormChip, elementOf, type FormActions } from "./forms";
import { PortraitArt } from "./portrait";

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
  actions: FormActions;
};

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
    actions,
  }: RecordProps) {
    const reduced = useReducedMotion() ?? false;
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
    const showCards = comfy || expanded;
    const hidden = total - visible.length;
    const alterNote = identity.alter
      ? ` (Alter${identity.alias ? ": " + identity.alias : ""})`
      : "";

    return (
      <article
        id={`identity-${identity.id}`}
        aria-label={`${identity.name}${alterNote}, ${ownedCount} of ${total} forms owned`}
        className={cn(
          "relative grid min-w-0 items-start gap-3 overflow-hidden rounded-lg border border-border bg-surface shadow-ef-1 [contain-intrinsic-size:auto_96px] [content-visibility:auto] grid-cols-[var(--pw)_minmax(0,1fr)]",
          comfy
            ? "p-3 [--pw:84px] md:p-4 md:[--pw:96px] lg:[--pw:112px]"
            : "p-2.5 [--pw:52px] md:[--pw:60px]",
        )}
      >
        <PortraitArt
          name={identity.name}
          element={element}
          src={portraitSrc}
          initialSize={comfy ? 40 : 24}
          glyphSize={comfy ? 22 : 14}
          dim={ownedCount === 0}
          frameOpacity={ownedCount ? 0.85 : 0.35}
        />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-h-7 min-w-0 items-center gap-2">
            <h3
              className={cn(
                "min-w-0 truncate font-serif font-semibold leading-[1.15] text-text",
                comfy ? "text-[20px] md:text-[22px]" : "text-[17px]",
              )}
              title={identity.name}
            >
              {identity.name}
            </h3>
            {identity.alter && <Badge>ALTER</Badge>}
            <span
              className={cn(
                "ml-auto shrink-0 font-sans text-[12.5px] font-semibold tabular-nums",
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
                className="-m-1.5 -mr-1.5 grid size-9 shrink-0 place-items-center rounded-sm text-text-2 hover:bg-secondary"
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
            <span className="-mt-[3px] truncate font-serif text-[13.5px] italic text-gold-ink">
              {identity.alias}
            </span>
          )}
          <span className="flex items-center gap-1.5 overflow-hidden whitespace-nowrap font-sans text-[12.5px] font-medium text-text-2">
            <ElementIcon element={element} size={14} />
            {elementLabels[element]}
            {lead.weapon && (
              <>
                <span aria-hidden="true" className="text-text-3">
                  ·
                </span>
                <WeaponIcon weapon={lead.weapon} size={14} />
                {weaponName(lead.weapon)}
              </>
            )}
            {lightShadow && points !== undefined && (
              <>
                <span aria-hidden="true" className="text-text-3">
                  ·
                </span>
                <span className="text-gold-ink">
                  {titleCase(lightShadow)} {points}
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
          <AnimatePresence initial={false}>
            {showCards && (
              <motion.div
                id={`${panel}-forms`}
                key="forms"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={t(reduced).expand}
                className="mt-2 grid gap-2 grid-cols-1 sm:[grid-template-columns:repeat(auto-fill,minmax(196px,1fr))]"
              >
                {visible.map((form) => (
                  <FormCard
                    key={form.id}
                    form={form}
                    progress={progress[form.id]}
                    actions={actions}
                  />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
          {hidden > 0 && (
            <span className="mt-1 font-sans text-[12px] italic text-text-3">
              {hidden} more {hidden === 1 ? "form" : "forms"} hidden by filters
            </span>
          )}
        </div>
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
    a.actions === b.actions &&
    a.onExpand === b.onExpand &&
    sameForms(a.visible, b.visible) &&
    sameProgress(a, b),
);
