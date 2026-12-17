import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "../../lib/cn";

const arch = { borderRadius: "50% 50% 4px 4px / 36% 36% 4px 4px" };

/** An unfilled seat: a dashed plate with the numeral. Decorative; the page text says the same in words. */
function Plate({ label, className }: { label: string; className?: string }) {
  return (
    <li className="grid justify-items-center gap-1.5">
      <span
        style={arch}
        className={cn(
          "relative grid aspect-[4/5] w-full place-items-center border border-dashed border-border-control bg-sunken text-text-3",
          className,
        )}
      >
        <Plus size={18} aria-hidden="true" />
      </span>
      <span className="font-serif text-[15px] text-text-2">{label}</span>
    </li>
  );
}

function Medallion({ label }: { label: string }) {
  return (
    <li className="grid justify-items-center gap-1.5">
      <span className="grid size-14 place-items-center rounded-full border border-dashed border-border-control bg-sunken text-text-3">
        <Plus size={16} aria-hidden="true" />
      </span>
      <span className="font-sans text-[13px] text-text-2">{label}</span>
    </li>
  );
}

/**
 * The first thing a player sees in the Team Builder: the table itself, empty, so the product is visible before there is
 * anything to put on it. Four frontline seats, two reserves and the Main and Sub Sidekicks, then one clear action.
 */
export function EmptyTable({ action }: { action: ReactNode }) {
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
          Arrange four frontline positions and two optional reserves, add Main
          and Sub Sidekicks, and keep notes.
        </p>
        {action}
        <p className="font-sans text-[14px] text-text-2">
          Your teams stay on this device. Planning never changes your
          collection.
        </p>
      </div>
      <div
        aria-hidden="true"
        className="grid gap-5 rounded-lg border border-border bg-canvas p-4 md:p-6"
      >
        <ol className="m-0 grid list-none grid-cols-4 gap-2 p-0 md:gap-4">
          {["I", "II", "III", "IV"].map((numeral) => (
            <Plate key={numeral} label={numeral} />
          ))}
        </ol>
        <div className="grid gap-5 border-t border-border pt-4 sm:grid-cols-[1fr_1fr]">
          <ol className="m-0 grid list-none grid-cols-2 gap-3 p-0">
            <Plate label="Reserve" className="aspect-[5/2]" />
            <Plate label="Reserve" className="aspect-[5/2]" />
          </ol>
          <ol className="m-0 grid list-none grid-cols-2 content-center gap-3 p-0">
            <Medallion label="Main Sidekick" />
            <Medallion label="Sub Sidekick" />
          </ol>
        </div>
      </div>
    </section>
  );
}
