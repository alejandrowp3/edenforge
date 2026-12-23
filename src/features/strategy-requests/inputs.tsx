"use client";

import { useId } from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "../../lib/cn";
import { choiceClass } from "../../components/ui/fields";

const control =
  "w-full rounded-md border border-border-control bg-surface px-3 py-2.5 font-sans text-[15px] text-text " +
  "placeholder:text-text-3 focus-visible:border-border-deco focus-visible:outline-none " +
  "aria-[invalid=true]:border-error";

/**
 * A labelled text control. The counter and the error are tied to the field with
 * aria-describedby, so a screen reader hears the limit and the reason together.
 */
export function Field({
  label,
  value,
  onChange,
  maxLength,
  rows,
  placeholder,
  hint,
  error,
  optional,
  disabled,
  inputMode,
  autoFocus,
  counterInLabel = false,
  trailing,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  maxLength?: number;
  rows?: number;
  placeholder?: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  disabled?: boolean;
  inputMode?: "url" | "text";
  /** Only for a field the owner has just asked to reveal. */
  autoFocus?: boolean;
  /**
   * The character count on the label's line instead of a line of its own,
   * for a dense form. The row below then appears only for a hint or an error.
   */
  counterInLabel?: boolean;
  /** A control on the input's own line, such as an Add button (single-line fields). */
  trailing?: React.ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const described =
    [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") ||
    undefined;
  const shared = {
    id,
    value,
    placeholder,
    maxLength,
    disabled,
    inputMode,
    autoFocus,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": described,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => onChange(event.target.value),
  };
  const counter = maxLength !== undefined && (
    <span
      className={cn(
        "shrink-0 font-sans text-[12px] tabular-nums",
        value.length > maxLength * 0.9 ? "text-warning" : "text-text-3",
      )}
    >
      {value.length}/{maxLength}
    </span>
  );
  const labelElement = (
    <label
      htmlFor={id}
      className="font-serif text-[14px] font-semibold text-text"
    >
      {label}
      {optional && (
        <span className="ml-1.5 font-normal text-text-3">(optional)</span>
      )}
    </label>
  );
  return (
    <div className="flex flex-col gap-1.5">
      {counterInLabel ? (
        <div className="flex items-baseline justify-between gap-3">
          {labelElement}
          {counter}
        </div>
      ) : (
        labelElement
      )}
      {trailing ? (
        <div className="flex items-center gap-2">
          <input {...shared} type="text" className={cn(control, "min-w-0")} />
          {trailing}
        </div>
      ) : rows ? (
        <textarea {...shared} rows={rows} className={cn(control, "resize-y")} />
      ) : (
        <input {...shared} type="text" className={control} />
      )}
      {(!counterInLabel || error || hint) && (
        <div className="flex items-start justify-between gap-3">
          <span className="min-w-0 flex-1">
            {error ? (
              <span
                id={errorId}
                role="alert"
                className="flex items-start gap-1.5 font-sans text-[13px] text-error"
              >
                <AlertTriangle
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                />
                {error}
              </span>
            ) : (
              hint && (
                <span id={hintId} className="font-sans text-[13px] text-text-3">
                  {hint}
                </span>
              )
            )}
          </span>
          {!counterInLabel && counter}
        </div>
      )}
    </div>
  );
}

/** A radio group of mutually exclusive chips, used for the request duration. */
export function ChoiceGroup<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  stacked = false,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string; hint?: string }[];
  onChange: (next: T) => void;
  disabled?: boolean;
  /**
   * One row of equal options with the hint under each label, for a dense
   * form, instead of chips that wrap onto a second row on a phone.
   */
  stacked?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="font-serif text-[14px] font-semibold text-text">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={id}
        className={stacked ? "grid gap-2" : "flex flex-wrap gap-2"}
        style={
          stacked
            ? {
                gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
              }
            : undefined
        }
      >
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex rounded-md border font-serif text-[14px] transition-colors duration-fast disabled:opacity-45",
              stacked
                ? "min-h-11 flex-col items-center justify-center px-1.5 py-1 text-center leading-[1.25]"
                : "h-11 items-center gap-1.5 px-3.5",
              choiceClass(value === option.value),
              value === option.value && "font-semibold",
            )}
          >
            {option.label}
            {option.hint &&
              (stacked ? (
                <>
                  {" "}
                  <span
                    className={cn(
                      "font-sans text-[12.5px]",
                      value !== option.value && "text-text-3",
                    )}
                  >
                    {option.hint}
                  </span>
                </>
              ) : (
                <span
                  className={cn(
                    "font-sans",
                    value !== option.value && "text-text-3",
                  )}
                >
                  · {option.hint}
                </span>
              ))}
          </button>
        ))}
      </div>
    </div>
  );
}
