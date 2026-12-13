"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Users } from "lucide-react";
import { ArtworkStage, PortraitArt } from "../../components/codex/portrait";
import { StyleBadge, awakeningOf } from "../../components/codex/controls";
import {
  elementOf,
  labelFor,
  type FormActions,
} from "../../components/codex/forms";
import {
  ElementIcon,
  PathIcon,
  StarGlyph,
  WeaponIcon,
  elementKey,
  elementLabels,
  weaponName,
} from "../../components/icons";
import { paths } from "../../components/icon-paths";
import { cn } from "../../lib/cn";
import {
  burst,
  bursts,
  curve,
  centreOf,
  play,
  pointOf,
  pop,
  reducedMotion,
  ring,
  settle,
  tune,
} from "../../lib/fx";
import { styleLabels, type Form } from "../catalog/schema";
import type { FormProgress } from "./model";

const ink: Record<string, string> = {
  fire: "text-el-fire",
  water: "text-el-water",
  earth: "text-el-earth",
  wind: "text-el-wind",
  thunder: "text-el-thunder",
  shade: "text-el-shade",
  crystal: "text-el-crystal",
  none: "text-el-none",
  unknown: "text-el-unknown",
};

const label =
  "font-sans text-[11.5px] font-semibold uppercase tracking-[0.12em] text-text-3";
const heading =
  "font-serif text-[15px] uppercase tracking-[0.16em] text-gold-ink";

export function rarityText(form: Form) {
  const list = form.rarities;
  if (!list?.length) return "Not in catalog";
  const low = Math.min(...list);
  const high = Math.max(...list);
  return low === high ? `${high}★` : `${low}★ to ${high}★`;
}

function Rise({
  delay,
  className,
  children,
}: {
  delay: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("motion-reduce:animate-none", className)}
      style={{
        animation: `ef-rise 560ms cubic-bezier(.2,.8,.2,1) ${delay}ms both`,
      }}
    >
      {children}
    </div>
  );
}

/**
 * Character Detail (EdenForge 2.0): the large elemental stage beside the record. Ownership and Stellar
 * Awakening use the same actions as the tiles; the progression form below keeps rarity, points and the
 * tri-state awakening exactly as before.
 */
export function CharacterDetail({
  form,
  siblings,
  progressOf,
  portraitOf,
  actions,
  position,
  canStep,
  backLabel,
  onBack,
  onStep,
  onPick,
  record,
}: {
  form: Form;
  siblings: readonly Form[];
  progressOf: (id: string) => FormProgress | undefined;
  portraitOf: (form: Form, variant: "thumbnail" | "artwork") => string | null;
  actions: FormActions;
  position: string;
  canStep: boolean;
  backLabel: string;
  onBack: () => void;
  onStep: (direction: 1 | -1) => void;
  onPick: (form: Form) => void;
  record: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const progress = progressOf(form.id);
  const owned = progress?.owned ?? false;
  const awakened = owned && progress?.stellar === true;
  const availability = awakeningOf(form.stellar);
  const element = elementOf(form);
  const key = elementKey(element);
  const alter = form.style.startsWith("AC");
  const name = alter && form.alias ? form.alias : form.name;
  const noSa = availability !== "available" && !awakened;
  // Only a catalog-confirmed awakening gets the gold treatment; a bare record stays muted.
  const verified = awakened && availability === "available";
  const unverified = availability === "unknown";

  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [form.id]);

  function toggleOwned(event: React.MouseEvent<HTMLButtonElement>) {
    const [x, y] = pointOf(event);
    const now = !owned;
    actions.onToggle(form.id);
    requestAnimationFrame(() => {
      pop(
        root.current?.querySelector('[data-seal="own"]'),
        now ? tune("seal") : [600, 30],
      );
      if (!now) return;
      ring(x, y, "var(--ef-owned)", 110);
      burst(x, y, bursts.owned);
      const art = root.current?.querySelector('[data-fx="art"]');
      if (art && !reducedMotion()) {
        const s = curve("lift");
        art.animate(
          [
            { transform: "scale(1.02) translateY(6px)" },
            { transform: "scale(1)" },
          ],
          { duration: s.duration, easing: s.easing },
        );
      }
    });
  }

  function toggleAwakened(event: React.MouseEvent<HTMLButtonElement>) {
    const [x, y] = pointOf(event);
    const now = !awakened;
    const star = event.currentTarget.querySelector("svg");
    actions.onAwaken(form.id, now);
    requestAnimationFrame(() => {
      pop(star, now ? tune("star") : [600, 30]);
      if (!now) return;
      const stage = root.current?.querySelector("[data-stage]");
      play(
        stage?.querySelector('[data-fx="shine"]'),
        [
          { transform: "translateX(-200%) skewX(-18deg)", opacity: 1 },
          { transform: "translateX(260%) skewX(-18deg)", opacity: 1 },
        ],
        { duration: 900, easing: "cubic-bezier(.35,.6,.2,1)" },
      );
      play(
        stage?.querySelector('[data-fx="halo"]'),
        [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }],
        { duration: 1000, easing: "ease-out" },
      );
      settle(stage, 0.985);
      const [cx, cy] = centreOf(
        stage?.querySelector('[data-fx="art"]') ?? stage,
      );
      burst(cx, cy, bursts.awaken);
      burst(x, y, bursts.awakenTap);
    });
  }

  return (
    <div
      ref={root}
      role="region"
      aria-label={`${name}, details`}
      onKeyDown={(event) => {
        if (
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLSelectElement
        )
          return;
        if (event.key === "Escape") onBack();
        if (canStep && event.key === "ArrowLeft") onStep(-1);
        if (canStep && event.key === "ArrowRight") onStep(1);
      }}
      className="ef-canvas fixed inset-x-0 top-[calc(56px+var(--ef-safe-top))] bottom-[calc(62px+var(--ef-safe-bottom))] z-30 overflow-y-auto overflow-x-hidden lg:inset-y-0 lg:left-[232px]"
    >
      <div className="grid min-h-full lg:grid-cols-[minmax(300px,1fr)_minmax(360px,1fr)]">
        <div
          data-stage
          className="relative h-[440px] lg:sticky lg:top-0 lg:h-dvh"
        >
          <ArtworkStage
            name={form.name}
            element={element}
            src={portraitOf(form, "artwork")}
            fallbackSrc={portraitOf(form, "thumbnail")}
            dim={!owned}
            awakened={verified}
            sharedName="ef-art"
            className="absolute inset-0"
          >
            <div className="absolute inset-x-6 top-6 z-[2] flex items-center gap-2">
              <button
                type="button"
                onClick={onBack}
                className="flex h-10 items-center gap-1.5 rounded-full bg-plate pl-2 pr-3.5 font-sans text-[14px] font-semibold text-text shadow-ef-1"
              >
                <ChevronLeft size={18} strokeWidth={2.2} aria-hidden="true" />
                {backLabel}
              </button>
              <span className="flex-1" />
              {canStep &&
                (["Previous form", "Next form"] as const).map((text, index) => (
                  <button
                    key={text}
                    type="button"
                    aria-label={text}
                    onClick={() => onStep(index === 0 ? -1 : 1)}
                    className="grid size-10 place-items-center rounded-full bg-plate text-text shadow-ef-1"
                  >
                    {index === 0 ? (
                      <ChevronLeft
                        size={18}
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        size={18}
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                ))}
            </div>
            <div className="absolute bottom-6 left-6 z-[2] flex gap-1.5">
              {form.style !== "NS" && (
                <StyleBadge
                  style={form.style}
                  label={styleLabels[form.style]}
                  className="h-6 px-2 text-[11.5px]"
                />
              )}
              <span className="flex h-6 items-center rounded-full bg-plate px-[9px] font-sans text-[12px] font-semibold text-gold-ink">
                {rarityText(form)}
              </span>
            </div>
          </ArtworkStage>
        </div>

        <div className="flex flex-col gap-[22px] px-4 pb-10 pt-[18px] lg:px-10 lg:pb-10 lg:pt-[34px]">
          <Rise delay={0} className="flex flex-col gap-2">
            <span
              className={cn(
                "flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.18em]",
                ink[key],
              )}
            >
              <ElementIcon element={key} size={16} />
              {form.elements.length > 0
                ? form.elements
                    .map((value) => elementLabels[elementKey(value)])
                    .join(" · ")
                : elementLabels[key]}{" "}
              · {styleLabels[form.style]}
            </span>
            <h1
              ref={title}
              tabIndex={-1}
              className="font-serif text-[38px] font-normal leading-none tracking-[-0.01em] outline-none [overflow-wrap:anywhere] [text-wrap:balance] lg:text-[54px]"
            >
              {form.name}
            </h1>
            {alter && form.alias && (
              <span className="font-sans text-[18px] font-medium text-gold-ink">
                {form.alias}
              </span>
            )}
            <div
              aria-hidden="true"
              className="mt-1.5 flex items-center gap-2.5 text-gold"
            >
              <span className="h-px w-11 flex-none bg-current" />
              <StarGlyph size={12} filled />
              <span className="h-px flex-1 bg-gradient-to-r from-current to-transparent" />
            </div>
          </Rise>

          <Rise
            delay={60}
            className="grid grid-cols-[repeat(auto-fit,minmax(128px,1fr))] gap-px overflow-hidden rounded-xl border border-border bg-border"
          >
            <div className="flex flex-col gap-1.5 bg-surface px-3.5 py-3">
              <span className={label}>Weapon</span>
              <span className="flex items-center gap-[7px] font-sans text-[15.5px] font-semibold">
                {form.weapon ? (
                  <>
                    <WeaponIcon weapon={form.weapon} size={17} />{" "}
                    {weaponName(form.weapon)}
                  </>
                ) : (
                  "Unknown"
                )}
              </span>
            </div>
            <div className="flex flex-col gap-1.5 bg-surface px-3.5 py-3">
              <span className={cn(label, "whitespace-nowrap")}>
                Light / Shadow
              </span>
              <span className="flex items-center gap-[7px] font-sans text-[15.5px] font-semibold">
                {form.lightShadow ? (
                  <>
                    <PathIcon
                      d={form.lightShadow === "light" ? paths.sun : paths.moon}
                      size={17}
                      stroke={1.8}
                    />
                    {form.lightShadow === "light" ? "Light" : "Shadow"}
                  </>
                ) : (
                  "Unknown"
                )}
              </span>
            </div>
            <div className="flex flex-col gap-1.5 bg-surface px-3.5 py-3">
              <span className={label}>Rarity</span>
              <span className="font-sans text-[15.5px] font-semibold text-gold-ink">
                {rarityText(form)}
                {progress?.rarity !== undefined && (
                  <span className="mt-0.5 block text-[12.5px] font-medium text-sa-ink">
                    Yours {progress.rarity}★
                  </span>
                )}
              </span>
            </div>
          </Rise>

          {form.personalities.length > 0 && (
            <Rise delay={100} className="flex flex-wrap gap-1.5">
              {form.personalities.map((tag) => (
                <span
                  key={tag}
                  data-el={key}
                  className="ef-band flex h-[30px] items-center whitespace-nowrap rounded-[15px] border border-border px-[11px] font-sans text-[13.5px] font-medium text-text"
                >
                  {tag}
                </span>
              ))}
            </Rise>
          )}

          <Rise delay={140} className="flex flex-col gap-2.5">
            <span className={heading}>Record</span>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-2.5">
              <button
                type="button"
                disabled={actions.readOnly}
                aria-pressed={owned}
                aria-label={`Ownership for ${labelFor(form)}`}
                onClick={toggleOwned}
                className={cn(
                  "flex min-h-[76px] items-center gap-3.5 rounded-xl border px-3.5 py-3 text-left transition-[background-color,border-color] duration-slow",
                  owned
                    ? "border-owned bg-owned-tint"
                    : "border-border-control bg-surface",
                )}
              >
                <span
                  data-seal="own"
                  className={cn(
                    "grid size-[46px] flex-none place-items-center rounded-full",
                    owned
                      ? "border-2 border-surface bg-owned text-on-owned shadow-[0_0_0_2px_var(--ef-owned)]"
                      : "border-[1.5px] border-dashed border-missing-border bg-plate text-missing-ink",
                  )}
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={owned ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14"} />
                  </svg>
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-serif text-[19px]">
                    {owned ? "Owned" : "Not owned"}
                  </span>
                  <span className="font-sans text-[13px] text-text-2">
                    {actions.readOnly
                      ? "Read-only snapshot."
                      : owned
                        ? "Recorded in your Codex. Clearing keeps your rarity, awakening and points."
                        : "Record this form as owned."}
                  </span>
                </span>
              </button>
              <button
                type="button"
                disabled={actions.readOnly || noSa}
                aria-pressed={awakened}
                aria-label={`Stellar Awakening for ${labelFor(form)}`}
                onClick={toggleAwakened}
                className={cn(
                  "flex min-h-[76px] items-center gap-3.5 rounded-xl border px-3.5 py-3 text-left transition-[background-color,border-color] duration-slow",
                  verified
                    ? "border-border-deco bg-sa-tint"
                    : "border-border-control bg-surface",
                  noSa && "opacity-60",
                )}
              >
                <span
                  className={cn(
                    "grid size-[46px] flex-none place-items-center",
                    verified
                      ? "text-sa"
                      : availability === "unknown" || awakened
                        ? "text-unknown-ink"
                        : "text-text-3",
                  )}
                >
                  <svg
                    width="36"
                    height="36"
                    viewBox="0 0 24 24"
                    fill={verified ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeDasharray={
                      availability === "unknown" || (awakened && !verified)
                        ? "2.2 2"
                        : undefined
                    }
                    strokeLinejoin="round"
                    style={{
                      filter: verified
                        ? "drop-shadow(0 0 6px rgba(227,203,143,.7))"
                        : undefined,
                    }}
                  >
                    <path d="M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1-2.1 7.4-2.1-7.4L2.5 12l7.4-2.1z" />
                  </svg>
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-serif text-[19px]">
                    {noSa
                      ? unverified
                        ? "Stellar Awakening not listed"
                        : "No Stellar Awakening"
                      : awakened
                        ? availability === "available"
                          ? "Stellar Awakened"
                          : "Stellar Awakening recorded"
                        : "Not awakened"}
                  </span>
                  <span className="font-sans text-[13px] text-text-2">
                    {noSa
                      ? unverified
                        ? "Not listed in the catalog for this form yet, so it can't be recorded."
                        : "The catalog lists none for this form."
                      : awakened
                        ? availability === "available"
                          ? "Recorded. Tap to clear."
                          : availability === "unavailable"
                            ? "The catalog lists none for this form. Tap to clear."
                            : "The catalog does not list eligibility yet. Tap to clear."
                        : "Recording it also records ownership."}
                  </span>
                </span>
              </button>
            </div>
          </Rise>

          {siblings.length > 1 && (
            <Rise delay={180} className="flex flex-col gap-2.5">
              <span className={heading}>Styles</span>
              <div className="flex flex-wrap gap-2">
                {siblings.map((sibling) => {
                  const own = progressOf(sibling.id)?.owned === true;
                  return (
                    <button
                      key={sibling.id}
                      type="button"
                      aria-current={sibling.id === form.id}
                      onClick={() => onPick(sibling)}
                      className={cn(
                        "flex h-14 items-center gap-2.5 rounded-[10px] border py-1 pl-1 pr-3.5",
                        sibling.id === form.id
                          ? "border-border-deco bg-raised"
                          : "border-border",
                      )}
                    >
                      <span className="block size-[46px] overflow-hidden rounded-[7px]">
                        <PortraitArt
                          name={sibling.name}
                          element={elementOf(sibling)}
                          src={portraitOf(sibling, "thumbnail")}
                          stage
                          dim={!own}
                          initialSize={20}
                          glyphSize={0}
                          frameOpacity={0}
                          objectY={30}
                          className="aspect-square rounded-none"
                        />
                      </span>
                      <span className="flex flex-col items-start">
                        <span className="font-sans text-[14px] font-semibold">
                          {sibling.style.startsWith("AC")
                            ? "Alter"
                            : sibling.style}
                        </span>
                        <span className="font-sans text-[12px] text-text-3">
                          {own ? "Owned" : "Not owned"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </Rise>
          )}

          <Rise delay={200} className="flex flex-col gap-2.5">
            <span className={heading}>Progression</span>
            {record}
          </Rise>

          <Rise
            delay={220}
            className="flex items-center gap-2 border-t border-border pt-3.5 font-sans text-[14px] text-text-2"
          >
            <Users size={16} strokeWidth={1.8} aria-hidden="true" />
            <span className="flex-1">{styleLabels[form.style]}</span>
            <span className="text-[13px] tabular-nums text-text-3">
              {position}
            </span>
          </Rise>
        </div>
      </div>
    </div>
  );
}
