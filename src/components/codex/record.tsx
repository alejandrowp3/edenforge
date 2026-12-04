"use client";

import { memo, useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/cn";
import { t } from "../../lib/motion";
import type { Form } from "../../features/catalog/schema";
import type { Identity } from "../../features/collection/identities";
import type { FormProgress } from "../../features/collection/model";
import { ElementLabel, WeaponIcon, titleCase, weaponLabels } from "../icons";
import { IconButton } from "../ui/button";
import { Badge } from "../ui/feedback";
import { FormCard, FormChip, elementOf, type FormActions } from "./forms";
import { FramedPortrait } from "./portrait";

export type RecordProps = {
  identity: Identity;
  /** Forms that match the current filters. Totals always use identity.forms. */
  visible: Form[];
  density: "compact" | "comfortable";
  progress: Record<string, FormProgress | undefined>;
  points?: number;
  portraitSrc: string | null;
  actions: FormActions;
};

const sameProgress = (a: RecordProps, b: RecordProps) =>
  a.identity.forms.every((form) => a.progress[form.id] === b.progress[form.id]);
const sameForms = (a: Form[], b: Form[]) =>
  a.length === b.length && a.every((form, i) => form === b[i]);

/** One character identity: framed portrait, serif name, optional Alter alias, and playable-form controls. */
export const CharacterRecord = memo(
  function CharacterRecord({
    identity,
    visible,
    density,
    progress,
    points,
    portraitSrc,
    actions,
  }: RecordProps) {
    const reduced = useReducedMotion() ?? false;
    const [expanded, setExpanded] = useState(false);
    const panel = useId();
    const comfortable = density === "comfortable";
    const lead = identity.forms[0];
    const element = elementOf(lead);
    const total = identity.forms.length;
    const ownedCount = identity.forms.filter(
      (form) => progress[form.id]?.owned,
    ).length;
    const lightShadow = identity.forms.find(
      (form) => form.lightShadow,
    )?.lightShadow;
    const showCards = comfortable || expanded;

    return (
      <article
        id={`identity-${identity.id}`}
        aria-labelledby={`${panel}-name`}
        className="relative overflow-hidden rounded-xl border border-border bg-surface shadow-ef-1 [contain-intrinsic-size:auto_96px] [content-visibility:auto]"
      >
        <div
          className={cn(
            "flex items-start gap-3 p-3",
            comfortable && "gap-4 p-4",
          )}
        >
          <FramedPortrait
            name={identity.name}
            element={element}
            src={portraitSrc}
            width={comfortable ? 88 : 52}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3
                id={`${panel}-name`}
                className={cn(
                  "font-serif font-semibold text-text [text-wrap:balance]",
                  comfortable ? "text-name-lg" : "text-name-md",
                )}
              >
                {identity.name}
              </h3>
              {identity.alter && <Badge tone="gold">Alter</Badge>}
            </div>
            {identity.alias && identity.alter && (
              <p className="font-serif text-alias italic text-text-2">
                {identity.alias}
              </p>
            )}
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-sans text-meta text-text-2">
              <ElementLabel element={element ?? "unknown"} size={13} />
              {lead.weapon && (
                <span className="inline-flex items-center gap-1">
                  <WeaponIcon weapon={lead.weapon} size={13} />
                  {weaponLabels[lead.weapon] ?? titleCase(lead.weapon)}
                </span>
              )}
              {lightShadow && points !== undefined && (
                <span className="text-gold-ink">
                  {titleCase(lightShadow)} {points}
                </span>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <p
              className="font-sans text-label font-semibold tabular-nums text-text-2"
              aria-label={`${ownedCount} of ${total} forms owned`}
            >
              <span className={ownedCount > 0 ? "text-owned-ink" : undefined}>
                {ownedCount}
              </span>
              <span className="text-text-3">/{total}</span>
            </p>
            {!comfortable && (
              <IconButton
                label={
                  expanded
                    ? `Hide form details for ${identity.name}`
                    : `Show form details for ${identity.name}`
                }
                aria-expanded={expanded}
                aria-controls={`${panel}-forms`}
                onClick={() => setExpanded((value) => !value)}
                className="-mr-2 -mt-1"
              >
                <ChevronDown
                  size={18}
                  className={cn(
                    "transition-transform duration-base",
                    expanded && "rotate-180",
                  )}
                />
              </IconButton>
            )}
          </div>
        </div>
        {!comfortable && (
          <div className="flex flex-wrap gap-2 px-3 pb-3">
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
              transition={t(reduced).viewSwap}
              className={cn(
                "grid gap-2.5 border-t border-border px-3 pb-3 pt-3 [grid-template-columns:repeat(auto-fill,minmax(min(196px,100%),1fr))]",
                comfortable && "border-t-0 px-4 pb-4 pt-0",
              )}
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
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-0.5 bg-border/60"
        >
          <div
            className="h-full origin-left bg-border-deco transition-transform duration-slower ease-standard"
            style={{ transform: `scaleX(${ownedCount / total})` }}
          />
        </div>
      </article>
    );
  },
  (a, b) =>
    a.identity === b.identity &&
    a.density === b.density &&
    a.points === b.points &&
    a.portraitSrc === b.portraitSrc &&
    a.actions === b.actions &&
    sameForms(a.visible, b.visible) &&
    sameProgress(a, b),
);
