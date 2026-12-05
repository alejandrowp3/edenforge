"use client";

import { alphabetRailWidth } from "../../components/codex/navigation";
import { cn } from "../../lib/cn";
import {
  CollectionHeading,
  CollectionFilterPanel,
  collectionContent,
  collectionFrame,
  collectionHeader,
  collectionHeaderRow,
  collectionRosterRow,
  collectionSection,
  collectionToolbar,
  portraitGrid,
  recordGrid,
  type CollectionVariant,
} from "./layout";
import { usePreferences } from "./preferences";

const block = "rounded-md bg-skeleton";
const items = Array.from({ length: 8 }, (_, index) => index);

/** Use the same layout rules as the collection, with decorative placeholders for controls and records. */
export function CollectionLoading({
  message,
  variant = "mine",
}: {
  message: string;
  variant?: CollectionVariant;
}) {
  const view = usePreferences((state) => state.view);
  const density = usePreferences((state) => state.density);
  const comfy = density === "comfortable";
  const grid = view === "grid";

  return (
    <div className={collectionFrame}>
      <CollectionFilterPanel loading>
        <span className={cn(block, "h-5 w-32")} />
        {items.slice(0, 5).map((index) => (
          <div key={index} className="grid gap-2">
            <span className={cn(block, "h-3 w-20")} />
            <span className={cn(block, "h-9 w-full")} />
          </div>
        ))}
      </CollectionFilterPanel>
      <div className={collectionContent}>
        <p role="status" className="sr-only">
          {message}
        </p>
        {variant !== "mine" && (
          <div
            aria-hidden="true"
            className="h-[86px] rounded-md border border-border bg-surface sm:h-[62px]"
          />
        )}
        <div className={collectionHeaderRow}>
          <header className={collectionHeader}>
            <CollectionHeading variant={variant} />
            {variant === "mine" && (
              <div aria-hidden="true" className="flex gap-2">
                <span className={cn(block, "h-11 w-11 md:w-32")} />
                <span className={cn(block, "h-11 w-[90px]")} />
              </div>
            )}
          </header>
          <div aria-hidden="true" className="@container min-w-0">
            <div className="h-[35px] rounded-md bg-skeleton md:hidden" />
            <div className="hidden h-[156px] rounded-lg border border-border bg-surface px-4 py-2.5 md:grid md:grid-cols-2 md:gap-4 @[694px]:h-[93px] @[694px]:grid-cols-4">
              {items.slice(0, 4).map((index) => (
                <span
                  key={index}
                  className={cn(block, "h-9 w-full max-w-36 self-center")}
                />
              ))}
            </div>
          </div>
        </div>
        <div aria-hidden="true" className={collectionToolbar}>
          <span
            className={cn(block, "h-11 min-w-0 flex-[1_1_140px] lg:h-[38px]")}
          />
          <span className={cn(block, "hidden h-[38px] w-[255px] lg:block")} />
          <span className={cn(block, "h-11 w-11 md:w-[90px]")} />
          <span className={cn(block, "h-[38px] w-[88px] lg:w-[305px]")} />
        </div>
        <div
          aria-hidden="true"
          className="-mt-1.5 hidden h-6 items-center md:flex"
        >
          <span className={cn(block, "h-3 w-32")} />
        </div>
        <div aria-hidden="true" className={collectionRosterRow}>
          <div className={cn(collectionSection, "flex-1")}>
            <div className="grid h-10 items-center">
              <span className={cn(block, "h-3 w-24")} />
            </div>
            <div
              aria-busy="true"
              aria-label="Loading collection"
              className={
                grid
                  ? portraitGrid
                  : recordGrid(comfy ? "comfortable" : "compact")
              }
            >
              {items.map((index) => (
                <div
                  key={index}
                  className={cn(
                    "min-w-0 overflow-hidden rounded-lg border border-border bg-surface",
                    !grid &&
                      "grid grid-cols-[var(--pw)_minmax(0,1fr)] items-start gap-3 min-h-32",
                    !grid &&
                      (comfy
                        ? "p-3 [--pw:84px] md:p-4 md:[--pw:96px] lg:[--pw:112px]"
                        : "p-2.5 [--pw:52px] md:[--pw:60px]"),
                  )}
                >
                  <span
                    className={cn(
                      block,
                      "block aspect-[4/5] animate-pulse motion-reduce:animate-none",
                      grid && "rounded-none",
                    )}
                  />
                  <div
                    className={cn(
                      "flex min-w-0 flex-col gap-2",
                      grid ? "p-2.5" : "pt-1",
                    )}
                  >
                    <span className={cn(block, "h-3.5 w-3/5")} />
                    <span className={cn(block, "h-2.5 w-2/5")} />
                    {!grid && (
                      <span
                        className={cn(
                          block,
                          comfy ? "h-16 w-4/5" : "h-8 w-20 max-w-full",
                        )}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div
            className={cn(
              block,
              alphabetRailWidth,
              "h-52 flex-none rounded-full",
            )}
          />
        </div>
      </div>
    </div>
  );
}
