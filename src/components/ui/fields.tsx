"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { IconButton } from "./button";

export function SearchField({
  value,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-11 min-w-0 items-center gap-2 rounded-md border-[1.5px] border-border-control bg-surface pl-3 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
        className,
      )}
    >
      <Search size={18} aria-hidden="true" className="shrink-0" />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-10 w-full min-w-0 bg-transparent font-sans text-body text-text outline-none placeholder:text-text-3 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <IconButton
          label="Clear search"
          onClick={() => onChange("")}
          className="size-10"
        >
          <X size={16} />
        </IconButton>
      )}
    </div>
  );
}

/** Toggle chip for filters. The visual chip is 38px; an invisible extension gives a 44px hit area. */
export function FilterChip({
  pressed,
  onClick,
  children,
  icon,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "relative inline-flex h-[38px] items-center gap-1.5 rounded-full border-[1.5px] px-3.5 font-sans text-label font-semibold transition-colors duration-fast before:absolute before:-inset-y-[3px] before:inset-x-0 before:content-['']",
        pressed
          ? "border-selected-border bg-selected text-text"
          : "border-border-control bg-surface text-text-2 hover:bg-secondary",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export type SegmentOption<T extends string> = {
  value: T;
  label: string;
  icon?: ReactNode;
  /** Hide the visible label (still the accessible name) below the `lg` breakpoint. */
  iconOnlyBelowLg?: boolean;
};

/** Radio group rendered as a segmented control, with arrow-key navigation. */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const group = useRef<HTMLDivElement>(null);
  function onKeyDown(event: KeyboardEvent) {
    const step = ["ArrowRight", "ArrowDown"].includes(event.key)
      ? 1
      : ["ArrowLeft", "ArrowUp"].includes(event.key)
        ? -1
        : 0;
    if (!step) return;
    event.preventDefault();
    const index = options.findIndex((option) => option.value === value);
    const next = options[(index + step + options.length) % options.length];
    onChange(next.value);
    window.requestAnimationFrame(() =>
      group.current
        ?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)
        ?.focus(),
    );
  }
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex gap-0.5 rounded-lg bg-secondary p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.iconOnlyBelowLg ? option.label : undefined}
            data-value={option.value}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded-md border px-3 font-sans text-label font-semibold transition-colors duration-fast lg:min-h-9",
              selected
                ? "border-border-deco bg-primary-bottom text-on-primary"
                : "border-transparent text-text-2 hover:bg-selected",
            )}
          >
            {option.icon}
            <span
              className={option.iconOnlyBelowLg ? "max-lg:sr-only" : undefined}
            >
              {option.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
