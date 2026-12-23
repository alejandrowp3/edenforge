import { Sparkles } from "lucide-react";
import { cn } from "../../../lib/cn";

/**
 * Marks a step that uses Another Force, or counts them ("2 Another Force") in a summary. Prominent but not loud, as
 * in the approved design: a Stellar Awakening tint pill with a gold hairline and the text label, never colour alone.
 */
export function AnotherForceMarker({
  count,
  className,
}: {
  count?: number;
  className?: string;
}) {
  return (
    <span
      data-another-force-marker
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-[5px] whitespace-nowrap rounded-full border border-border-deco bg-sa-tint pl-[7px] pr-[9px] font-serif text-[12px] font-semibold leading-none text-sa-ink",
        className,
      )}
    >
      <Sparkles aria-hidden="true" size={13} strokeWidth={1.9} />
      {count !== undefined && <span className="font-numeric">{count}</span>}
      Another Force
    </span>
  );
}
