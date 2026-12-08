import type { ReactNode } from "react";

export type CollectionVariant = "mine" | "preview" | "shared";

export const collectionHeaderRow =
  "grid gap-3 @[760px]:grid-cols-[minmax(264px,25%)_minmax(0,1fr)] @[760px]:items-center @[760px]:gap-5";
export const collectionHeader =
  "flex flex-wrap items-end justify-between gap-3 @[760px]:flex-col @[760px]:items-start";
export const collectionRosterRow = "flex min-w-0 items-start gap-2";
export const collectionSection = "flex min-w-0 flex-col gap-2.5";
export const collectionToolbar =
  "-mx-4 flex flex-wrap items-center gap-2 px-4 py-2 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8";

export function recordGrid(density: "compact" | "comfortable") {
  return density === "compact"
    ? "grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(310px,100%),1fr))]"
    : "grid gap-3.5 md:gap-5 [grid-template-columns:repeat(auto-fill,minmax(min(600px,100%),1fr))]";
}

export const portraitGrid =
  "m-0 grid list-none grid-cols-3 gap-2.5 p-0 md:gap-[18px] md:[grid-template-columns:repeat(auto-fill,minmax(164px,1fr))]";

export const collectionFrame =
  "flex min-h-full w-full items-start justify-center";
export const collectionContent =
  "@container flex min-w-0 max-w-[1800px] flex-1 flex-col gap-3 px-4 pb-12 pt-4 md:px-6 lg:px-8";

export function CollectionFilterPanel({
  loading = false,
  inert = false,
  children,
}: {
  loading?: boolean;
  inert?: boolean;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label={loading ? undefined : "Filter and sort"}
      aria-hidden={loading || undefined}
      inert={inert || undefined}
      className="sticky top-3 ml-8 mt-5 hidden max-h-[calc(100dvh-24px)] w-[264px] flex-none flex-col gap-5 overflow-y-auto rounded-lg border border-border bg-surface p-5 xl:flex"
    >
      {children}
    </aside>
  );
}

export function CollectionHeading({ variant }: { variant: CollectionVariant }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="font-sans text-[11.5px] font-semibold uppercase tracking-[0.18em] text-gold-ink md:text-[12px]">
        {variant === "mine"
          ? "The traveller’s codex"
          : variant === "preview"
            ? "Preview"
            : "Shared collection"}
      </span>
      <h1
        id="collection-title"
        className="font-serif text-[30px] font-normal leading-[1.06] tracking-[-0.01em] md:text-[32px] lg:text-[40px]"
      >
        {variant === "mine" ? "My Collection" : "Shared Collection"}
      </h1>
    </div>
  );
}
