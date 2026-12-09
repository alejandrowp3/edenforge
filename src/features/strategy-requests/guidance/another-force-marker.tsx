import { Sparkles } from "lucide-react";
import { cn } from "../../../lib/cn";

/**
 * Marks a step (or counts steps in a phase) that uses Another Force. Prominent but not loud: a gold hairline and
 * the text label, never colour alone. `count` renders the phase-header form, for example "Another Force ×2".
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
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-[3px] border border-border-deco bg-secondary px-1.5 py-[3px] font-sans text-[11px] font-semibold leading-none tracking-[0.04em] text-gold-ink",
        className,
      )}
    >
      <Sparkles aria-hidden="true" size={11} strokeWidth={2.2} />
      Another Force
      {count !== undefined && (
        <span className="font-numeric">
          <span aria-hidden="true"> ×{count}</span>
          <span className="sr-only">, {count} steps</span>
        </span>
      )}
    </span>
  );
}
