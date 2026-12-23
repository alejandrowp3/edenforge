"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../../lib/cn";

/**
 * Full-width disclosure for an optional part of a proposal, such as combat guidance (approved design: "Add combat
 * guidance (optional)" while closed, "Combat guidance" once open). Closed by default. Controlled with `open` and
 * `onOpenChange`, or uncontrolled with `defaultOpen`. The panel stays mounted while hidden, so editor state such as
 * open phases survives closing and reopening.
 */
export function StrategySection({
  title,
  closedTitle = title,
  optional = true,
  icon,
  open,
  defaultOpen = false,
  onOpenChange,
  summary,
  children,
  className,
}: {
  title: string;
  closedTitle?: string;
  optional?: boolean;
  icon?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Short status under the label, for example "2 phases · 7 steps". */
  summary?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const [own, setOwn] = useState(defaultOpen);
  const isOpen = open ?? own;
  const toggle = () => {
    if (open === undefined) setOwn(!isOpen);
    onOpenChange?.(!isOpen);
  };
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={`${id}-panel`}
        onClick={toggle}
        data-section-toggle
        className="ef-field flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-border-control bg-surface px-4 py-2 text-left font-serif text-[15px] font-medium text-text transition-colors duration-fast hover:bg-secondary motion-reduce:transition-none"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {icon}
          <span className="min-w-0">
            <span className="[overflow-wrap:anywhere]">
              {isOpen ? title : closedTitle}
            </span>
            {optional && (
              <span className="font-normal text-text-3"> (optional)</span>
            )}
            {summary && (
              <span className="block font-sans text-[13px] text-text-2">
                {summary}
              </span>
            )}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          size={16}
          className={cn(
            "shrink-0 text-text-2 transition-transform duration-fast motion-reduce:transition-none",
            isOpen && "rotate-180",
          )}
        />
      </button>
      <div
        id={`${id}-panel`}
        hidden={!isOpen}
        className="min-w-0 motion-safe:animate-ef-fade"
      >
        {children}
      </div>
    </div>
  );
}
