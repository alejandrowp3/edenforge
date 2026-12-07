"use client";

import { useMemo } from "react";
import { PathIcon, elementKey, elementLabels } from "../../components/icons";
import { elementPaths } from "../../components/icon-paths";
import { elementOf } from "../../components/codex/forms";
import { cn } from "../../lib/cn";
import type { Form } from "../catalog/schema";
import { elementOrder } from "./filters";

const ink: Record<string, string> = {
  fire: "var(--ef-el-fire)",
  water: "var(--ef-el-water)",
  earth: "var(--ef-el-earth)",
  wind: "var(--ef-el-wind)",
  thunder: "var(--ef-el-thunder)",
  shade: "var(--ef-el-shade)",
  crystal: "var(--ef-el-crystal)",
  none: "var(--ef-el-none)",
};

/**
 * Elemental medals: a progress ring per element that doubles as the element filter. The count uses each form's
 * primary element, the same one the tiles and the Team Builder use, and ignores every other filter.
 */
export function ElementMedals({
  forms,
  owned,
  selected,
  onToggle,
}: {
  forms: readonly Form[];
  owned: (id: string) => boolean;
  selected: readonly string[];
  onToggle: (element: string) => void;
}) {
  const rows = useMemo(
    () =>
      elementOrder
        .map((key) => {
          const list = forms.filter(
            (form) => elementKey(elementOf(form)) === key,
          );
          return {
            key,
            total: list.length,
            owned: list.filter((form) => owned(form.id)).length,
          };
        })
        .filter((row) => row.total > 0),
    [forms, owned],
  );
  return (
    <div
      role="group"
      aria-label="Filter by element"
      className="-mx-0.5 flex gap-1.5 overflow-x-auto px-0.5 pb-1 pt-0.5 [scrollbar-width:none] md:gap-3"
    >
      {rows.map((row) => {
        const active = selected.includes(row.key);
        const dim = selected.length > 0 && !active;
        const degrees = Math.round((row.owned / row.total) * 360);
        return (
          <button
            key={row.key}
            type="button"
            aria-pressed={active}
            aria-label={`${elementLabels[row.key]}: ${row.owned} of ${row.total} owned`}
            onClick={() => onToggle(row.key)}
            className={cn(
              "group flex min-w-16 shrink-0 flex-col items-center gap-[5px] px-0.5 py-1 transition-[opacity,transform] duration-slow ease-out hover:-translate-y-[3px] motion-reduce:hover:translate-y-0",
              dim && "opacity-45",
            )}
          >
            <span
              className="size-[54px] rounded-full p-[3px]"
              style={{
                background: `conic-gradient(${ink[row.key]} ${degrees}deg, var(--ef-border) 0)`,
                boxShadow: active ? `0 0 0 2px ${ink[row.key]}` : undefined,
              }}
            >
              <span
                data-el={row.key}
                className="ef-stage grid size-full place-items-center rounded-full border-2 border-surface text-white"
              >
                <PathIcon
                  d={elementPaths[row.key][1]}
                  size={20}
                  stroke={2}
                  className="drop-shadow-[0_1px_1px_rgba(0,0,0,.25)]"
                />
              </span>
            </span>
            <span className="font-sans text-[12px] font-semibold text-text-2">
              {elementLabels[row.key]}
            </span>
            <span className="-mt-1 font-sans text-[11.5px] tabular-nums text-text-3">
              {row.owned}/{row.total}
            </span>
          </button>
        );
      })}
    </div>
  );
}
