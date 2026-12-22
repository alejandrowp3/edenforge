import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  frontlinePositions,
  reservePositions,
  sidekickPositions,
  type Position,
  type SidekickPosition,
} from "./model";
import { positionNumerals, sidekickLabels } from "./picks";

const arch = { borderRadius: "50% 50% 4px 4px / 36% 36% 4px 4px" };
const seat =
  "group grid w-full justify-items-center gap-1.5 rounded-md outline-offset-4 disabled:opacity-60";
const plate =
  "relative grid w-full place-items-center border border-dashed border-border-control bg-sunken text-text-3 transition-colors duration-fast group-enabled:group-hover:border-text-3 group-enabled:group-hover:bg-secondary group-enabled:group-hover:text-text";

/** An unfilled position: choosing it starts the team with that position's picker open. */
function Plate({
  label,
  name,
  className,
  disabled,
  onClick,
}: {
  label: string;
  name: string;
  className?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-label={name}
        disabled={disabled}
        onClick={onClick}
        className={seat}
      >
        <span style={arch} className={cn(plate, "aspect-[4/5]", className)}>
          <Plus size={18} aria-hidden="true" />
        </span>
        <span className="font-serif text-[15px] text-text-2">{label}</span>
      </button>
    </li>
  );
}

function Medallion({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-label={`Choose the ${label}`}
        disabled={disabled}
        onClick={onClick}
        className={seat}
      >
        <span className={cn(plate, "size-14 rounded-full")}>
          <Plus size={16} aria-hidden="true" />
        </span>
        <span className="font-sans text-[13px] text-text-2">{label}</span>
      </button>
    </li>
  );
}

/**
 * The first thing a player sees in the Team Builder: the table itself, empty. Every position is a way in: choosing one
 * creates the team and opens the picker for it, and the main action starts at position I.
 */
export function EmptyTable({
  action,
  disabled,
  local,
  onSeat,
  onSidekick,
}: {
  action: ReactNode;
  disabled: boolean;
  /** False for Cloud teams, which are not kept on this device. */
  local: boolean;
  onSeat: (position: Position) => void;
  onSidekick: (position: SidekickPosition) => void;
}) {
  return (
    <section
      aria-labelledby="empty-team-title"
      className="grid gap-8 rounded-xl border border-border bg-surface p-6 shadow-ef-1 md:p-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-12"
    >
      <div className="flex flex-col items-start gap-4">
        <h2
          id="empty-team-title"
          className="font-serif text-[clamp(28px,3.2vw,40px)] leading-[1.1]"
        >
          Start your first team
        </h2>
        <p className="max-w-[46ch] font-sans text-[16px] leading-relaxed text-text-2">
          Choose four frontline travellers. Two reserves, Main and Sub Sidekicks
          and notes are optional, and you can name the team later.
        </p>
        {action}
        <p className="font-sans text-[14px] text-text-2">
          {local && "Your teams stay on this device. "}Planning never changes
          your collection.
        </p>
      </div>
      <div className="grid gap-5 rounded-lg border border-border bg-canvas p-4 md:p-6">
        <ol className="m-0 grid list-none grid-cols-4 gap-2 p-0 md:gap-4">
          {frontlinePositions.map((position) => (
            <Plate
              key={position}
              label={positionNumerals[position]}
              name={`Choose a traveller for position ${positionNumerals[position]}`}
              disabled={disabled}
              onClick={() => onSeat(position)}
            />
          ))}
        </ol>
        <div className="grid gap-5 border-t border-border pt-4 sm:grid-cols-[1fr_1fr]">
          <ol className="m-0 grid list-none grid-cols-2 gap-3 p-0">
            {reservePositions.map((position) => (
              <Plate
                key={position}
                label="Reserve"
                name={`Choose a traveller for reserve ${positionNumerals[position]}`}
                className="aspect-[5/2]"
                disabled={disabled}
                onClick={() => onSeat(position)}
              />
            ))}
          </ol>
          <ol className="m-0 grid list-none grid-cols-2 content-center gap-3 p-0">
            {sidekickPositions.map((position) => (
              <Medallion
                key={position}
                label={sidekickLabels[position]}
                disabled={disabled}
                onClick={() => onSidekick(position)}
              />
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
