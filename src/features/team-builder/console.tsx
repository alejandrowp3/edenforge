"use client";

import { useId, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { StyleBadge } from "../../components/codex/controls";
import { ElementLabel, WeaponIcon, weaponName } from "../../components/icons";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { styleLabels, type Form } from "../catalog/schema";
import type { TeamOwnership } from "./composition";
import {
  catalogCount,
  typedLines,
  type Build,
  type BuildField,
  type CatalogEdit,
} from "./build";
import { BuildPicker, canPick } from "./build-picker";
import { CommitField } from "./fields";
import type {
  Position,
  SidekickPosition,
  SidekickReference,
  Team,
} from "./model";
import { moveChoices, positionLabels, sidekickLabels } from "./picks";
import { formTitle, ownershipText } from "./present";
import { OwnershipMark } from "./seats";
import {
  sameSidekick,
  sidekickCandidates,
  sidekickName,
  sidekickStatus,
} from "./sidekicks";
import type { TeamResult } from "./runtime";

export function ConsoleHeader({
  eyebrow,
  title,
  alias,
  children,
  onClose,
  bare = false,
}: {
  bare?: boolean;
  eyebrow: string;
  title: string;
  alias?: string;
  children?: React.ReactNode;
  onClose?: () => void;
}) {
  if (bare) return <>{children}</>;
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-sans text-[13px] font-medium text-gold-ink">
          {eyebrow}
        </p>
        <h3 className="font-serif text-[22px] leading-[1.15] [overflow-wrap:anywhere]">
          {title}
        </h3>
        {alias && (
          <p className="font-sans text-[13px] font-medium text-gold-ink [overflow-wrap:anywhere]">
            {alias}
          </p>
        )}
        {children}
      </div>
      {onClose && (
        <button
          type="button"
          aria-label="Close editor"
          onClick={onClose}
          className="-mr-2 -mt-1 grid size-11 shrink-0 place-items-center rounded-md text-text-2 hover:bg-secondary"
        >
          <X size={20} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

type Token = unknown;

export type SeatConsoleProps = {
  position: Position;
  team: Team;
  form: Form | undefined;
  siblings: Form[];
  ownership: TeamOwnership;
  ownershipOf: (form: Form) => TeamOwnership;
  nameAt: (position: Position) => string | null;
  writable: boolean;
  begin: () => Token;
  bare?: boolean;
  onClose?: () => void;
  onChoose: () => void;
  onStyle: (form: Form) => void;
  onMove: (to: Position, method: "move" | "swap") => void;
  onReorder: (to: Position) => void;
  onRemove: () => void;
  onIntent: (value: string, token: Token) => Promise<TeamResult>;
  onNote: (value: string, token: Token) => Promise<TeamResult>;
  onBuild: (
    field: BuildField,
    value: string,
    token: Token,
  ) => Promise<TeamResult>;
  onBuildCatalog: (
    field: BuildField,
    edit: CatalogEdit,
    token: Token,
  ) => Promise<TeamResult>;
};

/** Seat console: style lanes, position intent, character note and every move path. Shared by the inline panel and the mobile sheet. */
export function SeatConsole(props: SeatConsoleProps) {
  const { position, team, form, siblings, writable } = props;
  const { assignment, intent } = team.slots[position];
  const [moving, setMoving] = useState(false);
  const label = positionLabels[position];
  const unknownForm = assignment && !form;

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-3 @[640px]:flex-row @[640px]:items-start @[640px]:justify-between @[640px]:gap-4">
        <ConsoleHeader
          eyebrow={label}
          title={
            assignment
              ? form
                ? formTitle(form)
                : "Unavailable form"
              : "Empty position"
          }
          onClose={props.onClose}
          bare={props.bare}
        >
          {form && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-sans text-[13px] text-text-2">
              <span>{styleLabels[form.style]}</span>
              {form.elements.length > 0 ? (
                form.elements.map((element, index) => (
                  <ElementLabel
                    key={`${element}${index}`}
                    element={element}
                    size={13}
                  />
                ))
              ) : (
                <span>No element recorded</span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <WeaponIcon weapon={form.weapon} size={13} />
                {form.weapon ? weaponName(form.weapon) : "No weapon recorded"}
              </span>
              <OwnershipMark ownership={props.ownership} />
            </p>
          )}
          {unknownForm && (
            <p className="mt-1 font-sans text-[13px] text-text-2 [overflow-wrap:anywhere]">
              Reference: {assignment.formId}. This form is not in this catalog
              version, so its details are unknown. Replace or remove it.
            </p>
          )}
          {!assignment && (
            <p className="mt-1 font-sans text-[13px] text-text-2">
              Optional. Choose a traveller, or set the intent for this position.
            </p>
          )}
        </ConsoleHeader>
        <div className="flex flex-wrap gap-2 @[640px]:flex-none @[640px]:justify-end">
          <Button
            className="h-10 px-3 text-[14px]"
            variant={assignment ? "secondary" : "primary"}
            disabled={!writable}
            onClick={props.onChoose}
            icon={<Users size={16} aria-hidden="true" />}
          >
            {assignment ? "Replace" : "Choose a traveller"}
          </Button>
          {assignment && (
            <>
              <Button
                className="h-10 px-3 text-[14px]"
                aria-expanded={moving}
                aria-controls={`moves-${position}`}
                disabled={!writable}
                onClick={() => setMoving((open) => !open)}
                icon={<ArrowRightLeft size={16} aria-hidden="true" />}
              >
                Move to…
              </Button>
              <Button
                className="h-10 px-3 text-[14px]"
                disabled={!writable || position === 0}
                onClick={() => props.onReorder((position - 1) as Position)}
                icon={<ArrowLeft size={16} aria-hidden="true" />}
                aria-label={
                  position === 0
                    ? "Earlier (already first)"
                    : `Earlier, to ${positionLabels[position - 1]}`
                }
              >
                Earlier
              </Button>
              <Button
                className="h-10 px-3 text-[14px]"
                disabled={!writable || position === 5}
                onClick={() => props.onReorder((position + 1) as Position)}
                icon={<ArrowRight size={16} aria-hidden="true" />}
                aria-label={
                  position === 5
                    ? "Later (already last)"
                    : `Later, to ${positionLabels[position + 1]}`
                }
              >
                Later
              </Button>
              <Button
                className="h-10 px-3 text-[14px]"
                variant="tertiary"
                disabled={!writable}
                onClick={props.onRemove}
                icon={<Trash2 size={16} aria-hidden="true" />}
              >
                Remove
              </Button>
            </>
          )}
        </div>
      </div>

      {form && siblings.length > 1 && (
        <section aria-labelledby={`lanes-${position}`}>
          <h4
            id={`lanes-${position}`}
            className="mb-1.5 font-sans text-[13.5px] font-semibold"
          >
            Forms of {form.name} · one per party
          </h4>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {siblings.map((sibling) => {
              const current = sibling.id === form.id;
              const ownership = props.ownershipOf(sibling);
              return (
                <li key={sibling.id}>
                  <button
                    type="button"
                    aria-pressed={current}
                    disabled={!writable || current}
                    onClick={() => props.onStyle(sibling)}
                    aria-label={`${current ? "Current form" : "Switch to"} ${styleLabels[sibling.style]}. ${ownershipText[ownership].label}.`}
                    className={cn(
                      "flex min-h-11 items-center gap-2 rounded-sm border px-2.5 font-sans text-[13.5px] disabled:opacity-100",
                      current
                        ? "border-selected-border bg-selected font-semibold"
                        : "border-border-control bg-surface hover:bg-secondary disabled:opacity-50",
                    )}
                  >
                    <StyleBadge
                      style={sibling.style}
                      label={styleLabels[sibling.style]}
                    />
                    <OwnershipMark ownership={ownership} />
                    <span className="text-text-2">
                      {current ? "Current" : "Switch"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <CommitField
        label={`Position intent · stays with ${label}`}
        hint="Describes the role of this position. It stays here when characters move."
        value={intent}
        maxLength={120}
        disabled={!writable}
        placeholder="For example: Main damage"
        begin={props.begin}
        onCommit={props.onIntent}
      />
      {assignment && (
        <CommitField
          label={
            <>
              Note for {form?.name ?? "this character"} · travels with the
              character
            </>
          }
          hint="Kept when the character moves or switches style. Ctrl+Enter saves."
          value={assignment.notes}
          maxLength={1000}
          multiline
          disabled={!writable}
          placeholder="Skills, order of actions, reminders"
          begin={props.begin}
          onCommit={props.onNote}
        />
      )}
      {assignment && (
        <BuildSection
          name={form?.name ?? "this character"}
          build={assignment.build}
          writable={writable}
          begin={props.begin}
          onBuild={props.onBuild}
          onBuildCatalog={props.onBuildCatalog}
        />
      )}

      {assignment && moving && (
        <div id={`moves-${position}`} className="flex flex-col gap-1.5">
          <p className="font-sans text-[13px] text-text-2">
            Move {form?.name ?? "this character"} to another position. An
            occupied position swaps places.
          </p>
          <ul className="m-0 grid list-none gap-1.5 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(200px,100%),1fr))]">
            {moveChoices(team, position).map(({ to, method }) => {
              const other = props.nameAt(to);
              return (
                <li key={to}>
                  <button
                    type="button"
                    onClick={() => {
                      setMoving(false);
                      props.onMove(to, method);
                    }}
                    className="flex min-h-11 w-full flex-col items-start justify-center rounded-sm border border-border-control bg-surface px-3 py-1.5 text-left font-sans text-[14px] hover:bg-secondary"
                  >
                    <span className="font-semibold">{positionLabels[to]}</span>
                    <span className="text-[12.5px] text-text-2">
                      {method === "swap" ? `Swap with ${other}` : "Empty"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export type SidekickConsoleProps = {
  position: SidekickPosition;
  reference: SidekickReference | null;
  writable: boolean;
  bare?: boolean;
  onClose?: () => void;
  onSet: (reference: SidekickReference) => void;
  onRemove: () => void;
};

/** Main/Sub Sidekick: 20 candidate forms (incomplete, unverified) or a team-local reference. */
export function SidekickConsole({
  position,
  reference,
  writable,
  bare,
  onClose,
  onSet,
  onRemove,
}: SidekickConsoleProps) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [style, setStyle] = useState("");
  const term = search.trim().toLocaleLowerCase("en");
  const candidates = sidekickCandidates.filter((candidate) =>
    `${candidate.name} ${candidate.style ?? ""}`
      .toLocaleLowerCase("en")
      .includes(term),
  );
  const field =
    "h-11 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text placeholder:text-text-3 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ConsoleHeader
        eyebrow={sidekickLabels[position]}
        title={sidekickName(reference) ?? "Not set"}
        onClose={onClose}
        bare={bare}
      >
        <p className="mt-1 font-sans text-[13px] text-text-2">
          {sidekickStatus(reference)}. This list is incomplete. EdenForge does
          not check whether you have recruited a Sidekick or every in-game rule
          for combining them.
        </p>
      </ConsoleHeader>

      <section
        aria-labelledby={`${id}-candidates`}
        className="flex flex-col gap-2"
      >
        <h4
          id={`${id}-candidates`}
          className="font-sans text-[13.5px] font-semibold"
        >
          Sidekicks · {sidekickCandidates.length}
        </h4>
        <label className="flex h-11 items-center gap-2 rounded-md border border-border-control bg-surface px-3 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search Sidekicks"
            placeholder="Search Sidekicks"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-full min-w-0 flex-1 border-0 bg-transparent font-sans text-[15px] text-text outline-none placeholder:text-text-3 [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
        <ul className="m-0 grid max-h-[260px] list-none gap-1.5 overflow-y-auto p-0 [grid-template-columns:repeat(auto-fill,minmax(min(210px,100%),1fr))]">
          {candidates.map((candidate) => {
            const next: SidekickReference = {
              kind: "catalog",
              formId: candidate.id,
            };
            const current = sameSidekick(reference, next);
            return (
              <li key={candidate.id}>
                <button
                  type="button"
                  aria-pressed={current}
                  disabled={!writable}
                  onClick={() => onSet(next)}
                  className={cn(
                    "flex min-h-11 w-full flex-col items-start justify-center rounded-sm border px-3 py-1.5 text-left font-sans disabled:opacity-60",
                    current
                      ? "border-selected-border bg-selected"
                      : "border-border-control bg-surface hover:bg-secondary",
                  )}
                >
                  <span className="text-[14.5px] font-semibold">
                    {candidate.name}
                    {candidate.style ? ` · ${candidate.style}` : ""}
                  </span>
                  <span className="text-[12.5px] text-text-2">
                    {sidekickStatus(next)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {candidates.length === 0 && (
          <p className="font-sans text-[13.5px] text-text-2">
            No Sidekick matches. Type a custom name below.
          </p>
        )}
      </section>

      <form
        aria-labelledby={`${id}-custom`}
        className="flex flex-col gap-2 rounded-md border border-border bg-sunken p-3"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (!trimmed) return;
          const label = style.trim();
          onSet({
            kind: "user-defined",
            name: trimmed,
            ...(label ? { style: label } : {}),
          });
          setName("");
          setStyle("");
        }}
      >
        <h4
          id={`${id}-custom`}
          className="font-sans text-[13.5px] font-semibold"
        >
          Custom name
        </h4>
        <p className="font-sans text-[12.5px] text-text-2">
          A name you type. It exists only in this team and is shown as a custom
          name.
        </p>
        <input
          aria-label="Sidekick name"
          placeholder="Name"
          maxLength={120}
          value={name}
          disabled={!writable}
          onChange={(event) => setName(event.target.value)}
          className={field}
        />
        <input
          aria-label="Sidekick style (optional)"
          placeholder="Style (optional)"
          maxLength={120}
          value={style}
          disabled={!writable}
          onChange={(event) => setStyle(event.target.value)}
          className={field}
        />
        <Button
          type="submit"
          disabled={!writable || !name.trim()}
          className="self-start"
        >
          Use this reference
        </Button>
      </form>

      {reference && (
        <Button
          variant="tertiary"
          className="self-start"
          disabled={!writable}
          onClick={onRemove}
          icon={<Trash2 size={16} aria-hidden="true" />}
        >
          Remove {sidekickLabels[position]}
        </Button>
      )}
    </div>
  );
}

const buildLabels: Record<BuildField, { label: string; placeholder: string }> =
  {
    grastas: { label: "Grastas", placeholder: "One per line" },
    ores: { label: "Ores", placeholder: "One per line" },
    weapon: { label: "Weapon", placeholder: "The weapon's name" },
    armor: { label: "Armor", placeholder: "One per line" },
    badges: { label: "Badges", placeholder: "One per line" },
  };
const buildOrder: BuildField[] = [
  "grastas",
  "ores",
  "weapon",
  "armor",
  "badges",
];

/**
 * What the character carries. The player types names; nothing here is checked against the game, because the
 * equipment catalog has no verified entries yet. The build is saved with the team and shared with it.
 */
function BuildSection({
  name,
  build,
  writable,
  begin,
  onBuild,
  onBuildCatalog,
}: {
  name: string;
  build: Build | undefined;
  writable: boolean;
  begin: () => Token;
  onBuild: SeatConsoleProps["onBuild"];
  onBuildCatalog: SeatConsoleProps["onBuildCatalog"];
}) {
  const filled = buildOrder.some(
    (field) => typedLines(build, field) || catalogCount(build, field),
  );
  // Open state is kept here so emptying the last field does not collapse the section under the focus.
  const [open, setOpen] = useState(filled);
  return (
    <details
      className="group rounded-md border border-border bg-surface-2 px-3 py-2"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer select-none font-sans text-[14px] font-medium text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        Build for {name}
        {filled ? "" : " · empty"}
      </summary>
      <div className="mt-2 flex flex-col gap-3">
        <p className="font-sans text-[13px] text-text-2">
          Pick Grastas, weapons and armor from the catalog, or type any name,
          one per line. Ctrl+Enter, or leaving the field, saves typed names.
          Catalog data comes from a community wiki and is not checked in the
          game yet. The build travels with the character and is included when
          you share the team.
        </p>
        {buildOrder.map((field) => {
          const kept = catalogCount(build, field);
          return (
            <div
              key={field}
              className="flex flex-col gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0"
            >
              <CommitField
                label={buildLabels[field].label}
                hint={
                  kept
                    ? field === "weapon"
                      ? "A weapon from the catalog is set. Typing a name replaces it."
                      : `${kept} from the catalog ${kept === 1 ? "is" : "are"} kept as it is.`
                    : undefined
                }
                value={typedLines(build, field)}
                maxLength={field === "weapon" ? 120 : 2400}
                multiline={field !== "weapon"}
                rows={2}
                disabled={!writable}
                placeholder={buildLabels[field].placeholder}
                begin={begin}
                onCommit={(value, token) => onBuild(field, value, token)}
              />
              {canPick(field) && (
                <BuildPicker
                  field={field}
                  label={buildLabels[field].label}
                  build={build}
                  disabled={!writable}
                  begin={begin}
                  onEdit={onBuildCatalog}
                />
              )}
            </div>
          );
        })}
      </div>
    </details>
  );
}
