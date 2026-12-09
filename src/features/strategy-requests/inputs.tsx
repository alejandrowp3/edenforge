"use client";

import { useId } from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "../../lib/cn";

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
    "aria-invalid": error ? true : undefined,
    "aria-describedby": described,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => onChange(event.target.value),
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="font-sans text-[14px] font-semibold text-text"
      >
        {label}
        {optional && (
          <span className="ml-1.5 font-normal text-text-3">(optional)</span>
        )}
      </label>
      {rows ? (
        <textarea {...shared} rows={rows} className={cn(control, "resize-y")} />
      ) : (
        <input {...shared} type="text" className={control} />
      )}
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
        {maxLength !== undefined && (
          <span
            className={cn(
              "shrink-0 font-sans text-[12px] tabular-nums",
              value.length > maxLength * 0.9 ? "text-warning" : "text-text-3",
            )}
          >
            {value.length}/{maxLength}
          </span>
        )}
      </div>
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
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string; hint?: string }[];
  onChange: (next: T) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="font-sans text-[14px] font-semibold text-text">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={id}
        className="flex flex-wrap gap-2"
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
              "flex h-11 items-center gap-1.5 rounded-md border px-3.5 font-sans text-[14px] transition-colors duration-fast disabled:opacity-45",
              value === option.value
                ? "border-border-deco bg-selected font-semibold text-text"
                : "border-border-control bg-surface text-text-2 hover:bg-secondary",
            )}
          >
            {option.label}
            {option.hint && (
              <span className="font-normal text-text-3">· {option.hint}</span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
