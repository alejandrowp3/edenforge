import { useId, useState, type ReactNode } from "react";
import { Check, LockKeyhole, Minus, Pencil, Plus, Star } from "lucide-react";
import { InlineNotice } from "../../components/ui/feedback";
import { Dialog } from "../../components/dialog";
import { Button, IconButton } from "../../components/ui/button";
import { choiceClass } from "../../components/ui/fields";
import { AlignmentIcon, StarGlyph, titleCase } from "../../components/icons";
import { cn } from "../../lib/cn";
import type { Form } from "../catalog/schema";
import type { SharePrivacy } from "./hosted-share";
import type { FormProgress } from "./model";
import { awakeningRecord, awakeningRecordText } from "./awakening";

const pointLabel = (form: Form) =>
  (form.lightShadow ? titleCase(form.lightShadow) : "Light / Shadow") +
  " points";

export type Visibility = { shared: boolean; privacy?: SharePrivacy };
function absence({ shared, privacy }: Visibility, field: keyof SharePrivacy) {
  if (privacy?.[field] === false) return "Not shared";
  if (shared && !privacy) return "Unrecorded or not shared";
  return "Unrecorded";
}

export function Meter({
  form,
  value,
  canEdit,
  individual,
  visibility,
  open,
}: {
  form: Form;
  value?: number;
  canEdit: boolean;
  individual: boolean;
  visibility: Visibility;
  open: () => void;
}) {
  const label = pointLabel(form);
  const missing = absence(visibility, "points");
  const hidden = value === undefined && missing !== "Unrecorded";
  const content = (
    <>
      <span className="digits">
        {hidden ? (
          <LockKeyhole size={23} />
        ) : (
          <>
            <strong>{value ?? "—"}</strong> / 255
          </>
        )}
      </span>
      <span>
        <small>
          <AlignmentIcon
            alignment={form.lightShadow === "shadow" ? "shadow" : "light"}
            size={21}
          />
          {label}
        </small>
        <em>
          {!canEdit && !visibility.shared && !visibility.privacy
            ? "Own a style to edit"
            : value === undefined
              ? missing
              : individual
                ? "Character progress"
                : "Shared across styles"}
        </em>
      </span>
      {canEdit && <Pencil size={18} />}
    </>
  );
  return canEdit ? (
    <button
      className="meter"
      onClick={open}
      aria-label={`Edit ${label} · ${value ?? "Unrecorded"}`}
    >
      {content}
    </button>
  ) : (
    <div className="meter">{content}</div>
  );
}

function Node({
  icon,
  title,
  hint,
  className,
  onClick,
  pressed,
  label,
}: {
  icon: ReactNode;
  title: ReactNode;
  hint: string;
  className?: string;
  onClick?: () => void;
  pressed?: boolean;
  label?: string;
}) {
  const content = (
    <>
      <span className="glyph">{icon}</span>
      <span className="description">
        <span>{title}</span>
        <em>{hint}</em>
      </span>
    </>
  );
  return onClick ? (
    <button
      className={cn("node", className)}
      aria-pressed={pressed}
      aria-label={label}
      onClick={onClick}
    >
      {content}
    </button>
  ) : (
    <div className={cn("node", className)}>{content}</div>
  );
}

function Stars({ rank }: { rank: number }) {
  return (
    <span className="rating">
      <span className="sr-only">{rank} stars</span>
      {Array.from({ length: rank }, (_, i) => (
        <Star key={i} size={20} fill="currentColor" strokeWidth={1} />
      ))}
    </span>
  );
}

export function Progression({
  form,
  progress,
  visibility,
  edit,
  toggle,
}: {
  form: Form;
  progress?: FormProgress;
  visibility: Visibility;
  edit?: (field: "rarity" | "stellar") => void;
  toggle?: () => void;
}) {
  const owned = !!progress?.owned;
  const record = awakeningRecord(form.stellar, !!progress?.stellar);
  const eligible = form.stellar === true;
  const active = owned && record === "verified";
  const missing = absence(visibility, "stellar");
  const state =
    record !== "none"
      ? !owned && record === "verified"
        ? "Recorded"
        : awakeningRecordText[record].short
      : progress?.stellar === false
        ? "Not awakened"
        : missing !== "Unrecorded"
          ? missing
          : !eligible
            ? form.stellar === false
              ? "Unavailable"
              : "Unverified"
            : !owned && edit
              ? "Awaken"
              : "Unrecorded";
  const canAwaken = eligible || progress?.stellar !== undefined;
  const rank = progress?.rarity;
  const fallback = absence(visibility, "rarity");
  const single =
    !rank && fallback === "Unrecorded" && form.rarities?.length === 1
      ? form.rarities[0]
      : undefined;
  const displayedRank = rank ?? single;
  const hint = rank
    ? edit
      ? "Your rarity"
      : "Recorded rarity"
    : single
      ? "Catalog rarity"
      : "Catalog · " +
        (form.rarities?.map((n) => n + "★").join(" / ") || "Unknown");
  return (
    <div className="nodes">
      <Node
        icon={owned ? <Check size={32} /> : <Plus size={32} />}
        title={owned ? "Owned" : "Not owned"}
        hint={
          form.style +
          " · " +
          (!toggle ? "Shared view" : owned ? "In collection" : "Add style")
        }
        className={owned ? "owned" : undefined}
        onClick={toggle}
        pressed={owned}
      />
      <Node
        icon={edit && owned ? <Pencil size={24} /> : <Star size={24} />}
        title={displayedRank ? <Stars rank={displayedRank} /> : fallback}
        hint={hint}
        className="rank"
        onClick={edit && owned ? () => edit("rarity") : undefined}
        label={"Edit rarity · " + (rank ? rank + " stars" : "Unrecorded")}
      />
      <Node
        icon={<StarGlyph size={32} filled={active} />}
        title={state}
        hint={
          state === "Unverified" ? "Stellar eligibility" : "Stellar Awakening"
        }
        className={
          active ? "lit" : form.stellar === undefined ? "unknown" : undefined
        }
        onClick={edit && canAwaken ? () => edit("stellar") : undefined}
        label={"Stellar Awakening · " + state}
      />
    </div>
  );
}

export type EditorCloud = {
  online: boolean;
  uncertain: boolean;
  saving: boolean;
  refresh: () => void;
};

function RejectedEdit({
  cloud,
  attempt,
}: {
  cloud?: EditorCloud;
  attempt: string;
}) {
  const reason = !cloud
    ? "Review the current record and try again."
    : !cloud.online
      ? "You’re offline. Reconnect and try again."
      : cloud.uncertain
        ? "Refresh cloud to check the previous save, then retry."
        : cloud.saving
          ? "Wait for the current save to finish, then retry."
          : "Check your session and the current record, then try again.";
  return (
    <InlineNotice
      tone="error"
      actions={
        cloud?.uncertain && (
          <Button
            type="button"
            variant="secondary"
            disabled={!cloud.online || cloud.saving}
            onClick={cloud.refresh}
          >
            Refresh cloud
          </Button>
        )
      }
    >
      Couldn’t save “{attempt}”. {reason}
    </InlineNotice>
  );
}

export function PointsEditor({
  form,
  siblings,
  value,
  enabled,
  cloud,
  save,
  close,
}: {
  form: Form;
  siblings: readonly Form[];
  value?: number;
  enabled: boolean;
  cloud?: EditorCloud;
  save: (next?: number) => boolean;
  close: () => void;
}) {
  const [draft, setDraft] = useState(value?.toString() ?? "");
  const [rejected, setRejected] = useState<string | null>(null);
  function submit(value?: number) {
    if (save(value)) close();
    else setRejected(value === undefined ? "Clear record" : value + " points");
  }
  const hint = useId();
  const valid = /^[0-9]{1,3}$/.test(draft) && Number(draft) <= 255;
  const score = valid ? Number(draft) : 0;
  return (
    <Dialog title={pointLabel(form)} onClose={close}>
      <form
        className="grid min-w-0 grid-cols-1 gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (enabled && valid && value !== score) submit(score);
        }}
      >
        <p>
          {form.name} · {siblings.map((f) => f.style).join(" / ")}
        </p>
        <div className="flex items-center gap-2">
          <IconButton
            label="Subtract one"
            disabled={!score}
            onClick={() => setDraft(String(score - 1))}
          >
            <Minus />
          </IconButton>
          <input
            name="points"
            aria-label="Points from 0 to 255"
            aria-describedby={hint}
            aria-invalid={!valid && draft !== ""}
            className="w-0 min-w-0 flex-1 rounded-md border border-border-control bg-surface py-2 text-center font-sans text-3xl aria-invalid:border-error font-medium"
            inputMode="numeric"
            autoComplete="off"
            placeholder="—"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <IconButton
            label="Add one"
            disabled={score === 255}
            onClick={() => setDraft(String(score + 1))}
          >
            <Plus />
          </IconButton>
        </div>
        <input
          className="h-11 w-full accent-owned"
          type="range"
          min={0}
          max={255}
          aria-label="Adjust points"
          value={score}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="grid grid-cols-5 gap-1">
          {[0, 80, 120, 200, 255].map((n) => (
            <Button
              key={n}
              type="button"
              className="px-0"
              variant="secondary"
              onClick={() => setDraft(String(n))}
            >
              {n}
            </Button>
          ))}
        </div>
        <p id={hint} role="status" className="text-small text-text-2">
          {!enabled
            ? "Own a style to edit points."
            : valid
              ? "One value applies to all styles of this identity."
              : draft
                ? "Enter a whole number from 0 to 255."
                : "Enter a value or clear the record."}
        </p>
        {rejected && <RejectedEdit cloud={cloud} attempt={rejected} />}
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            type="button"
            variant="tertiary"
            disabled={!enabled || value === undefined}
            onClick={() => submit(undefined)}
          >
            Clear record
          </Button>
          <Button
            type="submit"
            disabled={!enabled || !valid || score === value}
          >
            Save points
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function RecordEditor({
  field,
  form,
  progress,
  close,
  cloud,
  rank,
  stellar,
}: {
  field: "rarity" | "stellar";
  form: Form;
  progress?: FormProgress;
  close: () => void;
  cloud?: EditorCloud;
  rank: (value?: number) => boolean;
  stellar: (value?: boolean) => boolean;
}) {
  const [rejected, setRejected] = useState<string | null>(null);
  const rarity = field === "rarity";
  function choice(
    label: string,
    selected: boolean,
    choose: () => boolean,
    disabled = false,
  ) {
    return (
      <button
        key={label}
        type="button"
        className={cn(
          "flex min-h-11 items-center justify-center gap-2 rounded-sm border px-4 text-[15px]",
          choiceClass(selected),
          !selected && "text-text disabled:opacity-45",
        )}
        aria-pressed={selected}
        disabled={disabled || selected}
        onClick={() => {
          if (choose()) close();
          else setRejected(label);
        }}
      >
        {label}
        {selected && <Check aria-hidden="true" size={18} />}
      </button>
    );
  }
  return (
    <Dialog
      title={rarity ? "Your rarity" : "Stellar Awakening"}
      eyebrow={form.name + " · " + form.style}
      onClose={close}
    >
      <div className="grid gap-2">
        {rejected && <RejectedEdit cloud={cloud} attempt={rejected} />}
        {rarity ? (
          <>
            <p>
              Record the rank shown in your game. Catalog rarities stay
              unchanged.
            </p>
            {progress?.stellar === true && (
              <p>
                Stellar Awakening requires 5 stars.
                {progress.rarity !== 5 &&
                  " This historical record needs correction. Select 5 stars to correct it."}
              </p>
            )}
            {[2, 3, 4, 5].map((n) =>
              choice(
                n + " stars",
                n === progress?.rarity,
                () => rank(n),
                !progress?.owned || (progress?.stellar === true && n !== 5),
              ),
            )}
            {choice(
              "Unrecorded",
              progress?.rarity === undefined,
              () => rank(),
              !progress?.owned || progress?.stellar === true,
            )}
          </>
        ) : (
          <>
            {form.stellar !== true ? (
              <p>
                {form.stellar === false
                  ? "The catalog lists no awakening for this style."
                  : "Eligibility is not listed yet."}{" "}
                You can correct or clear your existing record.
              </p>
            ) : (
              choice(
                progress?.owned ? "Awakened" : "Own and awaken",
                !!progress?.owned && progress.stellar === true,
                () => stellar(true),
              )
            )}
            {progress?.owned &&
              (form.stellar === true || progress.stellar !== undefined) &&
              choice("Not awakened", progress.stellar === false, () =>
                stellar(false),
              )}
            {progress?.stellar !== undefined &&
              choice("Unrecorded", false, () => stellar())}
          </>
        )}
      </div>
    </Dialog>
  );
}
