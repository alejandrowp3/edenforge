"use client";

import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import { ElementLabel, WeaponIcon, weaponName } from "../../components/icons";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { renditionSource } from "../catalog/portrait";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import type { TeamOwnership } from "./composition";
import { type BuildField, type CatalogEdit, type OreEdit } from "./build";
import { BuildBoard } from "./build-board";
import type { OreSlot } from "./build-slots";
import { CommitField } from "./fields";
import type {
  Position,
  SidekickPosition,
  SidekickReference,
  Team,
} from "./model";
import {
  moveChoices,
  positionLabels,
  positionNumerals,
  sidekickLabels,
} from "./picks";
import { elementOf, formTitle, ownershipText, roles } from "./present";
import {
  awakeningRecordText,
  type AwakeningRecord,
} from "../collection/awakening";
import { AwakeningMark, OwnershipMark } from "./seats";
import {
  sameSidekick,
  listedSidekicks,
  sidekickName,
  sidekickStatus,
} from "./sidekicks";
import type { TeamResult } from "./runtime";
import { choiceClass } from "../../components/ui/fields";

/** Who the panel is about. In a dialog (`bare`) the dialog's own heading says it, and only the details are left. */
function ConsoleHeader({
  eyebrow,
  title,
  portrait,
  children,
  onClose,
  bare = false,
}: {
  bare?: boolean;
  eyebrow: string;
  title: string;
  portrait?: ReactNode;
  children?: ReactNode;
  onClose?: () => void;
}) {
  if (bare) return <>{children}</>;
  return (
    <div className="flex items-start gap-3">
      {portrait}
      <div className="min-w-0 flex-1">
        <p className="font-sans text-[13px] font-medium text-gold-ink">
          {eyebrow}
        </p>
        <h3 className="font-serif text-[24px] leading-[1.15] [overflow-wrap:anywhere]">
          {title}
        </h3>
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

/** One of the equal actions under the name: an icon over one or two words, five to a row in the narrowest panel. */
function Action({
  icon,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        "ef-field flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-sm border border-border-control bg-surface px-0.5 font-serif text-[12.5px] whitespace-nowrap max-[380px]:text-[11.5px] font-semibold text-text transition-colors duration-fast hover:bg-secondary disabled:opacity-45 aria-expanded:border-selected-border aria-expanded:bg-selected",
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

/** Words after a label that say nothing has to be filled in. */
const Optional = () => (
  <span className="font-normal text-text-2"> (optional)</span>
);

type Token = unknown;

export type SeatConsoleProps = {
  /** The seat card asked for the equipment dialog. */
  openEquipment?: boolean;
  onEquipmentOpened?: () => void;
  catalog: Catalog;
  position: Position;
  team: Team;
  form: Form | undefined;
  siblings: Form[];
  ownership: TeamOwnership;
  ownershipOf: (form: Form) => TeamOwnership;
  awakeningOf: (form: Form) => AwakeningRecord;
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
  /** A save that failed once its field is gone. `what` starts the sentence when it was not typed. */
  onUnsaved: (result: TeamResult, what?: string) => void;
  /** Light or Shadow points recorded for this character in the collection, when there are any. */
  points?: number;
  onBuildCatalog: (
    field: BuildField,
    edit: CatalogEdit,
    token: Token,
  ) => Promise<TeamResult>;
  onGrastaOre: (
    of: OreSlot,
    edit: OreEdit,
    token: Token,
  ) => Promise<TeamResult>;
};

/** Seat console: every move path, style, equipment, the position's role and the character's note. One column, for the panel beside the formation and the sheets on smaller screens. */
export function SeatConsole(props: SeatConsoleProps) {
  const { position, team, form, siblings, writable } = props;
  const { assignment, intent } = team.slots[position];
  const [moving, setMoving] = useState(false);
  const label = positionLabels[position];
  const unknownForm = assignment && !form;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ConsoleHeader
        eyebrow={label}
        title={
          assignment
            ? form
              ? formTitle(form)
              : "Unavailable form"
            : "Empty position"
        }
        portrait={
          form && (
            <span className="ef-arch block w-16 shrink-0">
              <PortraitArt
                name={form.name}
                element={elementOf(form)}
                src={renditionSource(form, props.catalog, "card")}
                fallbackSrc={renditionSource(form, props.catalog, "thumbnail")}
                stage
                initialSize={26}
                glyphSize={0}
                frameOpacity={0}
                className="aspect-[4/5] rounded-none"
                objectY={36}
              />
            </span>
          )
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
            <AwakeningMark awakening={props.awakeningOf(form)} />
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
            Optional. Choose a traveller, or say which role this position needs.
          </p>
        )}
      </ConsoleHeader>

      {assignment ? (
        <div
          role="group"
          aria-label={`${label} actions`}
          className="grid grid-cols-5 gap-1.5 max-[340px]:-mx-2 max-[340px]:gap-1"
        >
          <Action
            disabled={!writable}
            onClick={props.onChoose}
            icon={<Users size={17} aria-hidden="true" />}
          >
            Replace
          </Action>
          <Action
            aria-expanded={moving}
            aria-controls={`moves-${position}`}
            aria-label="Move to another position"
            disabled={!writable}
            onClick={() => setMoving((open) => !open)}
            icon={<ArrowRightLeft size={17} aria-hidden="true" />}
          >
            Move
          </Action>
          <Action
            disabled={!writable || position === 0}
            data-repeats="earlier"
            onClick={() => props.onReorder((position - 1) as Position)}
            icon={<ArrowLeft size={17} aria-hidden="true" />}
            aria-label={
              position === 0
                ? "Earlier (already first)"
                : `Earlier, to ${positionLabels[position - 1]}`
            }
          >
            Earlier
          </Action>
          <Action
            disabled={!writable || position === 5}
            data-repeats="later"
            onClick={() => props.onReorder((position + 1) as Position)}
            icon={<ArrowRight size={17} aria-hidden="true" />}
            aria-label={
              position === 5
                ? "Later (already last)"
                : `Later, to ${positionLabels[position + 1]}`
            }
          >
            Later
          </Action>
          <Action
            className="hover:border-error hover:bg-error-tint hover:text-error"
            disabled={!writable}
            onClick={props.onRemove}
            icon={<Trash2 size={17} aria-hidden="true" />}
          >
            Remove
          </Action>
        </div>
      ) : (
        <Button
          className="self-start"
          variant="primary"
          disabled={!writable}
          onClick={props.onChoose}
          icon={<Users size={16} aria-hidden="true" />}
        >
          Choose a traveller
        </Button>
      )}

      {assignment && moving && (
        <div id={`moves-${position}`} className="flex flex-col gap-1.5">
          <p className="font-sans text-[13px] text-text-2">
            Move {form?.name ?? "this character"} to another position. An
            occupied position swaps places.
          </p>
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {moveChoices(team, position).map(({ to, method }) => {
              const other = props.nameAt(to);
              return (
                <li key={to} className="min-w-0 flex-1 basis-[136px]">
                  <button
                    type="button"
                    onClick={() => {
                      setMoving(false);
                      props.onMove(to, method);
                    }}
                    className="ef-field flex min-h-11 size-full flex-col items-center justify-center rounded-sm border border-border-control bg-surface px-2.5 py-1.5 text-center font-serif text-[14px] hover:bg-secondary"
                  >
                    <span className="font-semibold">{positionLabels[to]}</span>
                    <span className="font-sans text-[12.5px] text-text-2">
                      {method === "swap" ? `Swap with ${other}` : "Empty"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {form && siblings.length > 1 && (
        <section aria-labelledby={`lanes-${position}`}>
          <h4
            id={`lanes-${position}`}
            className="mb-1.5 font-serif text-[13.5px] font-semibold"
          >
            Style
          </h4>
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {siblings.map((sibling) => {
              const current = sibling.id === form.id;
              const ownership = props.ownershipOf(sibling);
              const awakening = props.awakeningOf(sibling);
              return (
                <li key={sibling.id} className="min-w-0 flex-1 basis-[98px]">
                  <button
                    type="button"
                    aria-pressed={current}
                    disabled={!writable || current}
                    onClick={() => props.onStyle(sibling)}
                    aria-label={`${current ? "Current form" : "Switch to"} ${styleLabels[sibling.style]}. ${ownershipText[ownership].label}.${awakening === "none" ? "" : ` ${awakeningRecordText[awakening].label}.`}`}
                    className={cn(
                      "flex min-h-11 size-full flex-col items-center justify-center gap-0.5 rounded-sm border px-1 py-1.5 text-center font-serif text-[13.5px] font-semibold disabled:opacity-100 max-[380px]:text-[12.5px]",
                      choiceClass(current),
                      current
                        ? "[&_span]:border-current [&_span]:text-cta-text"
                        : "text-text disabled:opacity-50",
                    )}
                  >
                    {styleLabels[sibling.style]}
                    <OwnershipMark ownership={ownership} />
                    <AwakeningMark awakening={awakening} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {assignment && (
        <BuildBoard
          name={form?.name ?? "this character"}
          weaponType={form?.weapon}
          armorType={form?.armor}
          points={props.points}
          lightShadow={form?.lightShadow}
          build={assignment.build}
          writable={writable}
          begin={props.begin}
          onBuildCatalog={props.onBuildCatalog}
          onGrastaOre={props.onGrastaOre}
          onUnsaved={(result) =>
            props.onUnsaved(result, "Your last equipment change")
          }
          formId={form?.id}
          autoOpen={props.openEquipment}
          onAutoOpened={props.onEquipmentOpened}
        />
      )}

      <CommitField
        label={
          <>
            Role in position {positionNumerals[position]}
            <Optional />
          </>
        }
        hint="Stays with the position when characters move."
        value={intent}
        maxLength={120}
        presets={roles}
        disabled={!writable}
        placeholder="Or write your own"
        begin={props.begin}
        onCommit={props.onIntent}
        onUnsaved={props.onUnsaved}
      />
      {assignment && (
        <CommitField
          label={
            <>
              Note for {form?.name ?? "this character"}
              <Optional />
            </>
          }
          hint="Goes with the character. Saves when you leave the field."
          value={assignment.notes}
          maxLength={1000}
          multiline
          rows={3}
          disabled={!writable}
          placeholder="Skills, order of actions, reminders"
          begin={props.begin}
          onCommit={props.onNote}
          onUnsaved={props.onUnsaved}
        />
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

/** Main/Sub Sidekick: 28 listed candidate forms (incomplete, unverified) or a team-local reference. */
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
  const listed = listedSidekicks(
    reference?.kind === "catalog" ? reference.formId : undefined,
  );
  const candidates = listed.filter((candidate) =>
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
        title={sidekickName(reference) ?? "Choose a Sidekick"}
        onClose={onClose}
        bare={bare}
      >
        {reference && (
          <p className="mt-1 font-sans text-[13px] text-text-2">
            {sidekickStatus(reference)}
          </p>
        )}
      </ConsoleHeader>
      {reference && (
        <Button
          variant="tertiary"
          className="-my-2 -ml-2 self-start px-2 hover:bg-error-tint hover:text-error"
          disabled={!writable}
          onClick={onRemove}
          icon={<Trash2 size={16} aria-hidden="true" />}
        >
          Remove {sidekickLabels[position]}
        </Button>
      )}

      <section
        aria-labelledby={`${id}-candidates`}
        className="flex flex-col gap-2"
      >
        <h4
          id={`${id}-candidates`}
          className="font-serif text-[13.5px] font-semibold"
        >
          Sidekicks · {listed.length}
        </h4>
        <label className="ef-field flex h-11 items-center gap-2 rounded-md border border-border-control bg-surface px-3 text-text-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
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
        <ul className="m-0 grid list-none gap-1.5 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr))]">
          {candidates.map((candidate) => {
            const next: SidekickReference = {
              kind: "catalog",
              formId: candidate.id,
            };
            const current = sameSidekick(reference, next);
            const status = sidekickStatus(next);
            const detail = [candidate.style, status !== "Sidekick" && status]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={candidate.id}>
                <button
                  type="button"
                  aria-pressed={current}
                  disabled={!writable}
                  onClick={() => onSet(next)}
                  className={cn(
                    "flex min-h-11 size-full flex-col items-center justify-center rounded-sm border px-2.5 py-1.5 text-center font-serif disabled:opacity-60",
                    choiceClass(current),
                    current ? "[&_span]:text-cta-text" : "text-text",
                  )}
                >
                  <span className="text-[14.5px] font-semibold">
                    {candidate.name}
                  </span>{" "}
                  {detail && (
                    <span className="font-sans text-[12.5px] text-text-2">
                      {detail}
                    </span>
                  )}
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
          className="font-serif text-[13.5px] font-semibold"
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

      <p className="font-sans text-[12.5px] text-text-2">
        This list is incomplete. EdenForge does not check whether you have
        recruited a Sidekick or every in-game rule for combining them.
      </p>
    </div>
  );
}
