"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "../../lib/cn";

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
    <label
      className={cn(
        "flex h-11 min-w-0 items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
        className,
      )}
    >
      <Search
        size={18}
        strokeWidth={1.9}
        aria-hidden="true"
        className="shrink-0"
      />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-full min-w-0 flex-1 border-0 bg-transparent font-sans text-[15px] text-text outline-none placeholder:text-text-3 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
          // 44px to the touch on phones and tablets (over the 1px border), 36px with a pointer.
          className="-my-px grid h-11 w-11 shrink-0 place-items-center rounded-sm text-text-2 hover:bg-secondary lg:my-0 lg:size-9"
        >
          <X size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      )}
    </label>
  );
}

/** Multi-select filter chip. 44px on touch layouts, 38px with a pointer. */
export function FilterChip({
  pressed,
  onClick,
  children,
  icon,
  check = false,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  icon?: ReactNode;
  /** Style chips show a check instead of an icon. */
  check?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-sm border font-sans text-[13.5px] font-semibold transition-[background-color,border-color] duration-fast",
        "h-11 lg:h-[38px]",
        check ? "px-[13px]" : "pl-[9px] pr-[11px]",
        pressed
          ? "border-selected-border bg-selected text-text"
          : "border-border-control bg-surface text-text-2",
      )}
    >
      {check ? (
        <Check
          aria-hidden="true"
          size={13}
          strokeWidth={3}
          className={cn(
            "shrink-0 transition-[width,opacity] duration-fast",
            pressed ? "w-3.5 opacity-100" : "w-0 opacity-0",
          )}
        />
      ) : (
        icon
      )}
      {children}
    </button>
  );
}

export type SegmentOption<T extends string> = {
  value: T;
  label: string;
  count?: number;
  icon?: ReactNode;
  /** Hide the visible label (still the accessible name). */
  hideLabel?: boolean;
};

/**
 * Radio group rendered as a segmented control, with arrow-key navigation.
 * `track` is the quiet filter control; `view` is the filled view switcher.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  variant = "track",
  height = 40,
  className,
}: {
  label: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  variant?: "track" | "view";
  height?: number;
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
        "gap-0.5 rounded-md bg-secondary p-[3px]",
        variant === "view" ? "flex border border-border" : "grid",
        className,
      )}
      style={
        variant === "track"
          ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
          : undefined
      }
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.hideLabel ? option.label : undefined}
            title={option.hideLabel ? option.label : undefined}
            data-value={option.value}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            style={variant === "view" ? { height: 36 } : { minHeight: height }}
            className={cn(
              "flex items-center justify-center gap-[7px] rounded-sm font-sans text-[14px] leading-[1.15] transition-[background-color,color,box-shadow] duration-fast ease-standard",
              variant === "view"
                ? cn(
                    "min-w-10 whitespace-nowrap border px-2.5 font-semibold",
                    selected
                      ? "border-border-deco bg-primary-bottom text-on-primary"
                      : "border-transparent text-text-2",
                  )
                : cn(
                    "px-1 py-1 text-center",
                    selected
                      ? "bg-surface font-semibold text-text shadow-[var(--ef-shadow-1),inset_0_0_0_1px_var(--ef-border)]"
                      : "font-medium text-text-2",
                  ),
            )}
          >
            {option.icon}
            {!option.hideLabel && <span>{option.label}</span>}
            {option.count !== undefined && (
              <span className="font-medium tabular-nums text-text-3">
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
