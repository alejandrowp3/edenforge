"use client";

import { X } from "lucide-react";
import { PortraitArt } from "../../../components/codex/portrait";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/cn";
import type { Position } from "../../team-builder/model";
import { positionLabels, positionNumerals } from "../../team-builder/picks";
import type { FormView } from "./present";

/**
 * Six slots and the context bar (P7, approved prototype). The selected slot is
 * where the next roster choice goes; a slot marked "!" holds a character the
 * current snapshot no longer lists as shared.
 */
export function FormationStrip({
  slots,
  selected,
  views,
  affected,
  announcement,
  onSelect,
  onRemove,
  onClear,
  canUndo = false,
  onUndo,
}: {
  slots: readonly (string | null)[];
  selected: Position;
  views: ReadonlyMap<string, FormView>;
  affected: ReadonlySet<number>;
  /** The last change, read out politely. */
  announcement: string;
  onSelect: (position: Position) => void;
  onRemove: (position: Position) => void;
  onClear: () => void;
  /** Right after "Clear team", while the formation is still empty. */
  canUndo?: boolean;
  onUndo?: () => void;
}) {
  const filled = slots.filter(Boolean).length;
  const current = slots[selected];
  const view = current ? views.get(current) : undefined;
  return (
    <div className="flex flex-col gap-2">
      <div
        aria-hidden="true"
        className="grid grid-cols-6 gap-1 font-sans text-[12px] font-semibold uppercase tracking-[0.1em] text-text-3 min-[360px]:gap-1.5 md:gap-2"
      >
        <span className="col-span-4 border-b border-border pb-0.5">Front</span>
        <span className="col-span-2 border-b border-dashed border-border-control pb-0.5">
          Reserve
        </span>
      </div>
      <div
        role="group"
        aria-label="Formation"
        className="ef-strip grid grid-cols-6 gap-1 min-[360px]:gap-1.5 md:gap-2"
      >
        {slots.map((formId, index) => {
          const position = index as Position;
          const v = formId ? views.get(formId) : undefined;
          const stale = affected.has(index);
          const on = selected === position;
          return (
            <button
              key={index}
              type="button"
              data-slot={index}
              aria-pressed={on}
              aria-label={`${positionLabels[position]}: ${v ? v.full : "empty"}${stale ? ", no longer in the shared list" : ""}`}
              onClick={() => onSelect(position)}
              className={cn(
                "relative block aspect-[5/6] min-h-11 w-full min-w-0 overflow-hidden rounded-md border-[1.5px] bg-surface text-text transition-[border-color,box-shadow] duration-fast",
                index >= 4 && "border-dashed bg-secondary",
                !formId && "border-dashed bg-transparent",
                on
                  ? "!border-selected-border shadow-[0_0_0_1px_var(--ef-selected-border)]"
                  : "border-border-control",
              )}
            >
              {v ? (
                <PortraitArt
                  name={v.name}
                  element={v.element}
                  src={v.portrait}
                  initialSize={22}
                  glyphSize={10}
                  frameOpacity={0}
                  className="absolute inset-0 aspect-auto h-full rounded-none"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 grid place-items-center font-sans text-[22px] text-text-2"
                >
                  +
                </span>
              )}
              <span
                aria-hidden="true"
                className="absolute left-1/2 top-1 z-[2] grid h-[18px] min-w-[18px] -translate-x-1/2 place-items-center rounded-sm border border-border-deco bg-plate px-1 font-serif text-[12px] leading-none"
              >
                {positionNumerals[position]}
              </span>
              {stale && (
                <span
                  aria-hidden="true"
                  className="absolute right-0.5 top-0.5 z-[2] grid size-5 place-items-center rounded-full bg-warning font-sans text-[13px] font-bold text-canvas"
                >
                  !
                </span>
              )}
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 z-[2] hidden truncate bg-plate px-0.5 py-px text-center font-sans text-[12px] sm:block"
              >
                {v
                  ? v.name
                  : positionLabels[position].replace("Reserve", "Res.")}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-2 font-sans text-[14px] max-lg:border-0 max-lg:bg-transparent max-lg:px-0.5 max-lg:py-0">
        <div className="min-w-0 flex-[1_1_9rem]">
          <b className="font-semibold">{positionLabels[selected]}</b>
          {" · "}
          {view ? (
            <span className="[overflow-wrap:anywhere]">{view.full}</span>
          ) : (
            <span className="text-text-2">empty</span>
          )}
          <p className="hidden text-[13px] text-text-3 lg:block">
            {view
              ? "Choose another character below to replace it."
              : "Choose a character below to place it here."}
          </p>
          <p role="status" className="sr-only">
            {announcement}
          </p>
        </div>
        {view && (
          <Button
            icon={<X size={14} aria-hidden="true" />}
            aria-label={`Remove ${view.name} from ${positionLabels[selected]}`}
            onClick={() => onRemove(selected)}
          >
            Remove
          </Button>
        )}
        {filled > 1 && (
          <Button variant="tertiary" onClick={onClear}>
            Clear team
          </Button>
        )}
        {canUndo && onUndo && (
          <Button variant="secondary" onClick={onUndo}>
            Undo clear
          </Button>
        )}
      </div>
    </div>
  );
}
