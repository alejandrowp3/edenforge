"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "../../lib/cn";

// What is chosen looks like the primary button: same bevelled face and star.
export const chosen =
  "ef-selected ef-btn ef-primary relative isolate border-transparent text-cta-text";

/** The look of anything the player chooses between: a fine gold outline, and the primary face once chosen. */
export const choiceClass = (selected: boolean) =>
  selected
    ? chosen
    : "ef-field border-border-control bg-surface text-text-2 hover:bg-secondary";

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
        "ef-field flex h-11 min-w-0 items-center gap-2 rounded-md border border-border-control bg-surface pl-3 pr-1 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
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
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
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
        "flex items-center gap-1.5 rounded-sm border font-serif text-[13.5px] font-semibold transition-[background-color,border-color] duration-fast",
        "h-11 lg:h-[38px]",
        check ? "px-[13px]" : "pl-[9px] pr-[11px]",
        choiceClass(pressed),
      )}
    >
      {check ? (
        <Check
          aria-hidden="true"
          size={13}
          strokeWidth={3}
          className={cn(
            "shrink-0 transition-[width,opacity] duration-fast",
            pressed ? "w-3.5 opacity-100" : "-mr-1.5 w-0 opacity-0",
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
  /** A number, or its placeholder while it loads. */
  count?: ReactNode;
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
  // One thumb that slides to the chosen option. Until it has been measured (server render, first paint) the
  // option wears the look itself.
  const [thumb, setThumb] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>();
  useLayoutEffect(() => {
    const root = group.current;
    if (!root) return;
    const measure = () => {
      const chosenOption = root.querySelector<HTMLElement>(
        '[aria-checked="true"]',
      );
      if (!chosenOption?.offsetWidth) return setThumb(undefined);
      setThumb({
        x: chosenOption.offsetLeft,
        y: chosenOption.offsetTop,
        width: chosenOption.offsetWidth,
        height: chosenOption.offsetHeight,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const option of root.querySelectorAll("button"))
      observer.observe(option);
    return () => observer.disconnect();
  }, [value, options.length]);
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
    // At once: a frame later it could take focus back from wherever the player has gone since.
    group.current
      ?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)
      ?.focus();
  }
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "ef-field relative isolate gap-0.5 rounded-md border border-border bg-secondary p-[3px]",
        variant === "view" ? "flex" : "grid",
        className,
      )}
      style={
        variant === "track"
          ? {
              // Counted options share the row by content: "All forms 332" needs more than "Owned 0".
              gridTemplateColumns: options.some(
                (option) => option.count !== undefined,
              )
                ? `repeat(${options.length}, auto)`
                : `repeat(${options.length}, minmax(0, 1fr))`,
            }
          : undefined
      }
    >
      {thumb && (
        <span
          aria-hidden="true"
          className={cn(
            "ef-thumb pointer-events-none absolute left-0 top-0 rounded-sm transition-[transform,width,height] duration-[220ms] ease-out motion-reduce:transition-none",
            chosen,
            "absolute",
          )}
          style={{
            width: thumb.width,
            height: thumb.height,
            transform: `translate(${thumb.x}px, ${thumb.y}px)`,
          }}
        />
      )}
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
              "relative z-[1] flex items-center justify-center gap-[7px] rounded-sm font-serif text-[14px] leading-[1.15] transition-[background-color,color,box-shadow] duration-fast ease-standard",
              variant === "view"
                ? cn(
                    "min-w-10 whitespace-nowrap border px-2.5 font-semibold",
                    selected
                      ? thumb
                        ? "border-transparent text-cta-text"
                        : chosen
                      : "border-transparent text-text-2",
                  )
                : cn(
                    "py-1 text-center",
                    option.count === undefined
                      ? "px-1"
                      : "flex-wrap whitespace-nowrap px-2",
                    selected
                      ? cn(thumb ? "text-cta-text" : chosen, "font-semibold")
                      : "font-medium text-text-2",
                  ),
            )}
          >
            {option.icon}
            {!option.hideLabel && <span>{option.label}</span>}
            {option.count !== undefined && (
              <span className="font-sans font-medium tabular-nums opacity-70">
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
