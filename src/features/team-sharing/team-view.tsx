"use client";

import { useId, type ReactNode } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { PortraitArt } from "../../components/codex/portrait";
import { elementKey } from "../../components/icons";
import { cn } from "../../lib/cn";
import { t } from "../../lib/motion";
import type { Catalog } from "../catalog/schema";
import { elementOf, portraitSource } from "../team-builder/present";
import type { SidekickView, SlotView, TeamView } from "./view";

/** Plain text only: React escapes every string and nothing here is interpreted as markup or a link. */
const wrap = "[overflow-wrap:anywhere]";

function Crest({
  slot,
  catalog,
  initialSize,
  glyphSize,
  className,
  glyphPosition,
}: {
  slot: SlotView;
  catalog: Catalog;
  initialSize: number;
  glyphSize: number;
  className?: string;
  glyphPosition?: "bottom" | "middle";
}) {
  if (!slot.form)
    return (
      <span
        aria-hidden="true"
        className={cn(
          "grid aspect-[4/5] w-full place-items-center rounded-md border border-dashed border-border-control bg-sunken font-serif text-text-3",
          className,
        )}
      >
        {slot.historical ? "?" : <Plus size={glyphSize} strokeWidth={1.5} />}
      </span>
    );
  return (
    <PortraitArt
      name={slot.form.name}
      element={elementOf(slot.form)}
      src={portraitSource(slot.form, catalog)}
      initialSize={initialSize}
      glyphSize={glyphSize}
      glyphPosition={glyphPosition}
      className={className}
      objectY={15}
    />
  );
}

function Medallion({
  initial,
  size,
  className,
}: {
  initial: string;
  size: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-full border border-border-deco font-serif text-gold-ink",
        className,
      )}
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {initial}
    </span>
  );
}

function Reveal({ children, id }: { children: ReactNode; id?: string }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <motion.div
      id={id}
      initial={{ opacity: 0, y: reduced ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={t(reduced).viewSwap}
    >
      {children}
    </motion.div>
  );
}

function Disclosure({
  open,
  onToggle,
  controls,
  children,
  className,
}: {
  open: boolean;
  onToggle: () => void;
  controls: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-md font-sans text-[14px] font-medium text-gold-ink hover:underline hover:underline-offset-2",
        className,
      )}
    >
      {children}
      <ChevronDown
        size={16}
        aria-hidden="true"
        className={cn(
          "transition-transform duration-base motion-reduce:transition-none",
          open && "rotate-180",
        )}
      />
    </button>
  );
}

/**
 * Compact public layout inside the Share team sheet. It renders the exact projection the visitor will see,
 * so the review is of the public content itself and not of a summary of it.
 */
export function PreviewCard({
  view,
  catalog,
  detailOpen,
  onToggleDetail,
  stamp,
}: {
  view: TeamView;
  catalog: Catalog;
  detailOpen: boolean;
  onToggleDetail: () => void;
  /** Rendered over the card's corner once published. */
  stamp?: ReactNode;
}) {
  const detailId = useId();
  const notes = [...view.front, ...view.reserve].filter((slot) => slot.note);
  const hasDetail = notes.length > 0 || view.strategy.length > 0;
  return (
    <section
      aria-label="Public preview"
      className="relative flex flex-col gap-3 rounded-lg border border-border bg-surface p-3.5 shadow-ef-1"
    >
      {stamp}
      <div className="flex flex-col gap-0.5 pr-24">
        {view.purpose && (
          <p
            className={cn(
              "font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink",
              wrap,
            )}
          >
            {view.purpose}
          </p>
        )}
        <h3 className={cn("font-serif text-[21px] leading-[1.15]", wrap)}>
          {view.name}
        </h3>
      </div>
      <ol className="m-0 grid list-none grid-cols-2 gap-2 p-0">
        {view.front.map((slot) => (
          <li
            key={slot.position}
            className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-raised p-1.5"
          >
            <span className="block w-10 shrink-0">
              <Crest
                slot={slot}
                catalog={catalog}
                initialSize={16}
                glyphSize={9}
                glyphPosition="middle"
                className="rounded-[5px]"
              />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-sans text-[11px] font-semibold leading-[1.3] text-text-3">
                {slot.numeral}
                {slot.intent ? ` · ${slot.intent}` : ""}
              </span>
              <span
                className={cn(
                  "font-serif text-[14.5px] leading-[1.15]",
                  slot.historical && "text-text-2",
                  wrap,
                )}
              >
                {slot.name}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-2">
        {view.reserve.map((slot) => (
          <div
            key={slot.position}
            className="flex min-w-0 items-center gap-2 rounded-md border border-dashed border-border-control p-1.5"
          >
            <span className="block w-8 shrink-0">
              <Crest
                slot={slot}
                catalog={catalog}
                initialSize={13}
                glyphSize={8}
                glyphPosition="middle"
                className="rounded-[4px]"
              />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="font-sans text-[11px] font-semibold text-text-3">
                {slot.numeral} · Reserve
              </span>
              <span
                className={cn(
                  "font-serif text-[14px] leading-[1.15]",
                  slot.historical && "text-text-2",
                  wrap,
                )}
              >
                {slot.name}
              </span>
            </span>
          </div>
        ))}
        {view.sidekicks.map((sidekick) => (
          <div
            key={sidekick.position}
            className="flex min-w-0 items-center gap-2 p-1.5"
          >
            <Medallion
              initial={sidekick.initial}
              size={32}
              className="bg-sunken"
            />
            <span className="flex min-w-0 flex-col">
              <span className="font-sans text-[11px] font-semibold text-text-3">
                {sidekick.position === "main" ? "Main" : "Sub"} Sidekick
              </span>
              <span
                className={cn("font-serif text-[14px] leading-[1.15]", wrap)}
              >
                {sidekick.name}
              </span>
            </span>
          </div>
        ))}
      </div>
      {hasDetail && (
        <>
          <Disclosure
            open={detailOpen}
            onToggle={onToggleDetail}
            controls={detailId}
            className="-my-1 h-11 self-start"
          >
            {detailOpen ? "Hide notes and strategy" : "Show notes and strategy"}
          </Disclosure>
          {detailOpen && (
            <Reveal id={detailId}>
              <div className="flex flex-col gap-2 border-t border-border pt-2.5">
                {notes.map((slot) => (
                  <p
                    key={slot.position}
                    className={cn(
                      "text-[13.5px] leading-[1.45] [text-wrap:pretty]",
                      wrap,
                    )}
                  >
                    <strong className="font-semibold">
                      {slot.numeral} {slot.name}:
                    </strong>{" "}
                    {slot.note}
                  </p>
                ))}
                {view.strategy.map((paragraph, index) => (
                  <p
                    key={index}
                    className={cn(
                      "text-[14px] leading-[1.5] [text-wrap:pretty]",
                      wrap,
                    )}
                  >
                    {paragraph}
                  </p>
                ))}
              </div>
            </Reveal>
          )}
        </>
      )}
    </section>
  );
}

function SectionHeading({
  id,
  title,
  open,
  onToggle,
  controls,
  hideLabel,
  showLabel,
  hidden,
}: {
  id: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  controls: string;
  hideLabel: string;
  showLabel: string;
  hidden?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <h2
        id={id}
        className="font-serif text-[15px] font-normal uppercase tracking-[0.18em] text-gold-ink"
      >
        {title}
      </h2>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
      {!hidden && (
        <Disclosure
          open={open}
          onToggle={onToggle}
          controls={controls}
          className="h-11 px-1"
        >
          {open ? hideLabel : showLabel}
        </Disclosure>
      )}
    </div>
  );
}

function FrontTile({
  slot,
  catalog,
  notesOpen,
}: {
  slot: SlotView;
  catalog: Catalog;
  notesOpen: boolean;
}) {
  const key = slot.form ? elementKey(elementOf(slot.form)) : null;
  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
      <span className="relative block">
        <Crest
          slot={slot}
          catalog={catalog}
          initialSize={34}
          glyphSize={14}
          className="aspect-[5/4] rounded-none"
        />
        <span
          aria-hidden="true"
          className="absolute left-2 top-2 rounded-[4px] bg-plate px-[7px] py-[3px] font-sans text-[11.5px] font-semibold leading-none text-text"
        >
          {slot.numeral}
        </span>
        {key && (
          <span
            aria-hidden="true"
            className="absolute right-2 top-2 size-2.5 rounded-full"
            style={{ background: `var(--ef-el-${key}-fill)` }}
          />
        )}
      </span>
      <span className="flex flex-1 flex-col gap-0.5 px-2.5 pb-2.5 pt-2">
        {slot.intent && (
          <span
            className={cn(
              "font-sans text-[11.5px] font-semibold uppercase tracking-[0.06em] text-gold-ink",
              wrap,
            )}
          >
            {slot.intent}
          </span>
        )}
        <span
          className={cn(
            "font-serif text-[16.5px] leading-[1.15]",
            slot.historical && "text-text-2",
            wrap,
          )}
        >
          {slot.name}
        </span>
        {slot.form && (
          <span className="font-sans text-[12.5px] text-text-3">
            {slot.alias && (
              <span className="font-medium text-gold-ink">{slot.alias} </span>
            )}
            {slot.styleLabel}
          </span>
        )}
        {slot.historicalLine && (
          <span className={cn("font-sans text-[12.5px] text-text-3", wrap)}>
            {slot.historicalLine}
          </span>
        )}
        {slot.note && notesOpen && (
          <Reveal>
            <p
              className={cn(
                "mt-1.5 text-[13.5px] leading-[1.45] text-text-2 [text-wrap:pretty]",
                wrap,
              )}
            >
              {slot.note}
            </p>
          </Reveal>
        )}
      </span>
    </li>
  );
}

function ReserveTile({
  slot,
  catalog,
  notesOpen,
}: {
  slot: SlotView;
  catalog: Catalog;
  notesOpen: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-dashed border-border-control p-2.5">
      <div className="flex items-center gap-2.5">
        <span className="block w-11 shrink-0">
          <Crest
            slot={slot}
            catalog={catalog}
            initialSize={17}
            glyphSize={10}
            glyphPosition="middle"
            className="rounded-md"
          />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="font-sans text-[11.5px] font-semibold uppercase tracking-[0.06em] text-text-3">
            {slot.numeral} Reserve{slot.intent ? ` · ${slot.intent}` : ""}
          </span>
          <span
            className={cn(
              "font-serif text-base leading-[1.15]",
              slot.historical && "text-text-2",
              wrap,
            )}
          >
            {slot.name}
          </span>
          {slot.historicalLine && (
            <span className={cn("font-sans text-[12.5px] text-text-3", wrap)}>
              {slot.historicalLine}
            </span>
          )}
        </span>
      </div>
      {slot.note && notesOpen && (
        <p
          className={cn(
            "text-[13.5px] leading-[1.45] text-text-2 [text-wrap:pretty]",
            wrap,
          )}
        >
          {slot.note}
        </p>
      )}
    </div>
  );
}

function SidekickTile({ sidekick }: { sidekick: SidekickView }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-lg bg-sunken p-2.5">
      <Medallion initial={sidekick.initial} size={44} className="bg-surface" />
      <span className="flex min-w-0 flex-col">
        <span className="font-sans text-[11.5px] font-semibold uppercase tracking-[0.06em] text-text-3">
          {sidekick.position === "main" ? "Main" : "Sub"} Sidekick
        </span>
        <span className={cn("font-serif text-base leading-[1.15]", wrap)}>
          {sidekick.name}
        </span>
        <span className={cn("font-sans text-[12.5px] text-text-3", wrap)}>
          {sidekick.detail}
        </span>
      </span>
    </div>
  );
}

/** Formation and strategy sections of the public page. */
export function PublicSections({
  view,
  catalog,
  notesOpen,
  strategyOpen,
  onToggleNotes,
  onToggleStrategy,
}: {
  view: TeamView;
  catalog: Catalog;
  notesOpen: boolean;
  strategyOpen: boolean;
  onToggleNotes: () => void;
  onToggleStrategy: () => void;
}) {
  const id = useId();
  const hasNotes = [...view.front, ...view.reserve].some((slot) => slot.note);
  return (
    <>
      <section
        aria-labelledby={`${id}-formation`}
        className="flex flex-col gap-3"
      >
        <SectionHeading
          id={`${id}-formation`}
          title="Formation"
          open={notesOpen}
          onToggle={onToggleNotes}
          controls={`${id}-formation-body`}
          hideLabel="Hide notes"
          showLabel="Show notes"
          hidden={!hasNotes}
        />
        <div id={`${id}-formation-body`} className="flex flex-col gap-3">
          <ol className="m-0 grid list-none grid-cols-2 gap-2.5 p-0 md:grid-cols-4">
            {view.front.map((slot) => (
              <FrontTile
                key={slot.position}
                slot={slot}
                catalog={catalog}
                notesOpen={notesOpen}
              />
            ))}
          </ol>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] gap-2.5">
            {view.reserve.map((slot) => (
              <ReserveTile
                key={slot.position}
                slot={slot}
                catalog={catalog}
                notesOpen={notesOpen}
              />
            ))}
            {view.sidekicks.map((sidekick) => (
              <SidekickTile key={sidekick.position} sidekick={sidekick} />
            ))}
          </div>
        </div>
      </section>
      {view.strategy.length > 0 && (
        <section
          aria-labelledby={`${id}-strategy`}
          className="flex flex-col gap-3"
        >
          <SectionHeading
            id={`${id}-strategy`}
            title="Strategy"
            open={strategyOpen}
            onToggle={onToggleStrategy}
            controls={`${id}-strategy-body`}
            hideLabel="Hide strategy"
            showLabel="Show strategy"
          />
          {strategyOpen && (
            <Reveal id={`${id}-strategy-body`}>
              <div className="flex max-w-[66ch] flex-col gap-3 md:mx-auto">
                {view.strategy.map((paragraph, index) => (
                  <p
                    key={index}
                    className={cn(
                      "text-[15.5px] leading-[1.62] [text-wrap:pretty] md:text-[16.5px]",
                      wrap,
                    )}
                  >
                    {paragraph}
                  </p>
                ))}
              </div>
            </Reveal>
          )}
        </section>
      )}
    </>
  );
}
