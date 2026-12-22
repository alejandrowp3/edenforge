"use client";

import { Check } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { FilterChip } from "../../components/ui/fields";
import { cn } from "../../lib/cn";
import { explainResult, type TeamResult } from "./runtime";

const control =
  "w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text placeholder:text-text-3 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * A text field that saves when focus leaves it. The team version is captured when typing begins, so a change made in
 * another tab in the meantime is reported as stale and the typed text is kept instead of overwriting it.
 */
export function CommitField<Token>({
  label,
  hint,
  value,
  maxLength,
  multiline = false,
  rows = 4,
  presets,
  disabled = false,
  busy = false,
  placeholder,
  begin,
  onCommit,
  onUnsaved,
}: {
  label: ReactNode;
  hint?: string;
  value: string | undefined;
  maxLength: number;
  multiline?: boolean;
  rows?: number;
  /** Common answers, one press each. Pressing the current one clears it. */
  presets?: readonly string[];
  disabled?: boolean;
  /** Another change to the team is being saved. A suggestion waits for it, because it would be refused as stale. */
  busy?: boolean;
  placeholder?: string;
  begin: () => Token;
  onCommit: (value: string, token: Token) => Promise<TeamResult>;
  /** The field is gone and its text was not saved, so only the page can still say so. */
  onUnsaved: (reason: string) => void;
}) {
  const id = useId();
  const current = value ?? "";
  const [draft, setDraft] = useState(current);
  const [base, setBase] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const token = useRef<{ value: Token } | null>(null);
  const cancelled = useRef(false);
  const sending = useRef<string | null>(null);
  const gone = useRef(false);
  const chosen = useRef<{ at: number; chip: HTMLElement } | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (!justSaved) return;
    const timer = setTimeout(() => setJustSaved(false), 2200);
    return () => clearTimeout(timer);
  }, [justSaved]);
  const dirty = draft.trim() !== current;
  if (current !== base) {
    setBase(current);
    if (draft === base) setDraft(current);
  }

  async function commit(value = draft) {
    const started = token.current ?? { value: begin() };
    token.current = null;
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(current);
      setError(null);
      return;
    }
    const next = value.trim();
    // Leaving the field while the same text is still being saved is not a second change.
    if (next === sending.current) return;
    if (next === current) {
      setDraft(current);
      setError(null);
      return;
    }
    setSaving(true);
    setJustSaved(false);
    sending.current = next;
    const result = await onCommit(next, started.value);
    sending.current = null;
    setSaving(false);
    const reason = result.status === "saved" ? null : explainResult(result);
    setError(reason);
    if (!reason) setJustSaved(true);
    else if (gone.current) onUnsaved(reason);
  }
  // The panel changes place with the width of the window, and another tab can take the character away. Neither moves
  // focus first, so text still being typed is saved here, and text already refused is told.
  const leave = useEffectEvent(() => {
    if (waiting !== null) return onUnsaved("Choose the suggestion again.");
    if (!dirty || sending.current !== null) return;
    if (token.current) void commit();
    else if (error) onUnsaved(error);
  });
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      leave();
    };
  }, []);

  const choose = useEffectEvent((next: string) => {
    setWaiting(null);
    // Its button was off during the other save, which drops focus to the page.
    if (document.activeElement === document.body) chosen.current?.chip.focus();
    void commit(next);
  });
  useEffect(() => {
    if (waiting === null || busy) return;
    const timer = window.setTimeout(() => choose(waiting));
    return () => window.clearTimeout(timer);
  }, [waiting, busy]);

  const handlers = {
    id,
    value: draft,
    maxLength,
    disabled,
    placeholder,
    "aria-describedby": `${id}-help`,
    "aria-invalid": error ? true : undefined,
    // Editing begins at the first change, not at focus. Moving from one field to the next focuses the new field while
    // the previous one is still saving, so a version taken at focus is already out of date by the time it is used.
    onChange: (event: { target: { value: string } }) => {
      token.current ??= { value: begin() };
      setDraft(event.target.value);
    },
    onBlur: () => void commit(),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === "Escape" && draft !== current) {
        event.stopPropagation();
        // In a drawer or a sheet this Escape is for the text, not for the dialog around it.
        event.preventDefault();
        cancelled.current = true;
        (event.target as HTMLElement).blur();
      } else if (
        event.key === "Enter" &&
        (!multiline || event.ctrlKey || event.metaKey)
      ) {
        event.preventDefault();
        (event.target as HTMLElement).blur();
      }
    },
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label
        htmlFor={id}
        className="font-sans text-[13.5px] font-semibold text-text"
      >
        {label}
      </label>
      {presets && (
        <fieldset
          disabled={disabled}
          aria-label="Suggestions"
          // A press keeps focus in this text field, so half-typed text is replaced instead of being saved first.
          onMouseDown={(event) => event.preventDefault()}
          className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0 disabled:opacity-60"
        >
          {presets.map((preset) => (
            <FilterChip
              key={preset}
              pressed={draft.trim() === preset}
              onClick={(event) => {
                const chip = event.currentTarget;
                // One that could not be saved is tried again; only the saved one is cleared.
                const next =
                  draft.trim() === preset && current === preset ? "" : preset;
                const at = performance.now();
                const again = chosen.current && at - chosen.current.at <= 500;
                chosen.current = { at, chip };
                // The second half of a double click does not take back the first.
                if (!next && again) return;
                // Text in any other field is saved as focus leaves it, before this.
                if (document.activeElement?.id !== id) chip.focus();
                setDraft(next);
                setWaiting(next);
              }}
            >
              {preset}
            </FilterChip>
          ))}
        </fieldset>
      )}
      {multiline ? (
        <textarea rows={rows} className={cn(control, "py-2.5")} {...handlers} />
      ) : (
        <input type="text" className={cn(control, "h-11")} {...handlers} />
      )}
      <div className="flex items-start justify-between gap-3 font-sans text-[12.5px] text-text-3">
        <p id={`${id}-help`} className="m-0">
          {hint}
        </p>
        <span
          role="status"
          aria-live="polite"
          className={cn(
            "inline-flex shrink-0 items-center gap-1 whitespace-nowrap",
            justSaved && !saving && !dirty && "text-owned-ink",
          )}
        >
          {saving ? (
            "Saving…"
          ) : dirty && !disabled ? (
            "Not saved yet"
          ) : justSaved ? (
            <>
              <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              Saved
            </>
          ) : null}
        </span>
      </div>
      {error && (
        <p role="alert" className="font-sans text-[13px] text-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Rename. Stays open with the typed name when the save is refused. */
export function NameDialog({
  title,
  eyebrow,
  submitLabel,
  initial,
  onSubmit,
  onClose,
}: {
  title: string;
  eyebrow: string;
  submitLabel: string;
  initial: string;
  onSubmit: (name: string) => Promise<TeamResult>;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next) {
      setError("Enter a name for the team.");
      return;
    }
    setBusy(true);
    const result = await onSubmit(next);
    setBusy(false);
    if (result.status === "saved") onClose();
    else setError(explainResult(result));
  }

  return (
    <Dialog
      title={title}
      eyebrow={eyebrow}
      onClose={onClose}
      closeDisabled={busy}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={id}
            className="font-sans text-[13.5px] font-semibold text-text"
          >
            Team name
          </label>
          <input
            id={id}
            autoFocus
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.target.select()}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className={cn(control, "h-11")}
          />
          {error && (
            <p
              id={`${id}-error`}
              role="alert"
              className="text-[13px] text-error"
            >
              {error}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export type Choice = {
  label: string;
  variant?: "primary" | "secondary" | "destructive";
  onChoose: () => void | Promise<void>;
};

/** A decision the player must make. The first choice is the default action; Cancel is always offered. */
export function ChoiceDialog({
  title,
  eyebrow,
  children,
  choices,
  onClose,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  choices: Choice[];
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={title}
      eyebrow={eyebrow}
      onClose={onClose}
      closeDisabled={busy}
    >
      <div className="font-sans text-[15px] text-text-2 [overflow-wrap:anywhere]">
        {children}
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        {choices.map((choice) => (
          <Button
            key={choice.label}
            variant={choice.variant ?? "secondary"}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await choice.onChoose();
              setBusy(false);
            }}
          >
            {choice.label}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
