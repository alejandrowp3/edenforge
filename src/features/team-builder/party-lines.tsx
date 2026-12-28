import { cn } from "../../lib/cn";

/** The boxes of a team in the library, shared with its loading placeholder. */
export const partyLines = {
  // Always there, also with nothing to add up, so the cards stay where they are when the collection arrives.
  totals:
    "mb-1.5 flex h-5 items-center justify-end gap-3 font-sans text-[13px] font-semibold tabular-nums text-text",
  lines: "flex flex-col gap-2 @[26rem]:flex-row",
  front: { columns: "grid-cols-4", share: "@[26rem]:flex-[4_1_0.75rem]" },
  reserves: {
    columns: "grid-cols-4 @[26rem]:grid-cols-2",
    share: "@[26rem]:flex-[2_1_0.25rem]",
  },
};
export const libraryGrid =
  "m-0 grid list-none gap-3 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(500px,100%),1fr))]";
export const libraryCard =
  "flex min-w-0 flex-col gap-3 rounded-lg border bg-surface p-4";

/** The rule between front line and reserves: a spear point and two beads at each end. Upright beside the
 * reserves, lying down when they wrap below. */
export function Divider({ className }: { className?: string }) {
  // One end, drawn pointing left along a 0..200 axis; the other is its mirror.
  const end = (
    <>
      <path d="M0 6 17 1.5 14 6l3 4.500Z" />
      <path d="M17 6 22 2.500 27 6l-5 3.500ZM27 6l4-2.800L35 6l-4 2.800Z" />
    </>
  );
  const rule = (
    <>
      {end}
      <g transform="translate(200 0) scale(-1 1)">{end}</g>
      <path d="M34 5.400H166v1.200H34Z" />
    </>
  );
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 200 12"
        className={cn(
          "h-3 w-full fill-current text-text-3 @[26rem]:hidden",
          className,
        )}
      >
        {rule}
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 12 200"
        preserveAspectRatio="xMidYMid meet"
        className={cn(
          "hidden w-3 shrink-0 self-stretch fill-current text-text-3 @[26rem]:block",
          className,
        )}
      >
        <g transform="matrix(0 1 1 0 0 0)">{rule}</g>
      </svg>
    </>
  );
}
