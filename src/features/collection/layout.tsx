export type CollectionVariant = "mine" | "preview" | "shared";

export const collectionRosterRow = "flex min-w-0 items-start gap-2";
export const collectionSection = "flex min-w-0 flex-col gap-2.5";

export function recordGrid(density: "compact" | "comfortable") {
  return density === "compact"
    ? "grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(310px,100%),1fr))]"
    : "grid gap-3.5 md:gap-5 [grid-template-columns:repeat(auto-fill,minmax(min(600px,100%),1fr))]";
}

export const collectionFrame =
  "flex min-h-full w-full items-start justify-center";
export function CollectionHeading({
  variant,
  owner,
}: {
  variant: CollectionVariant;
  owner?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="font-sans text-[11.5px] font-semibold uppercase tracking-[0.18em] text-gold-ink md:text-[12px]">
        {variant === "mine"
          ? "The traveller’s codex"
          : variant === "preview"
            ? "Preview · not shared yet"
            : "Shared with you"}
      </span>
      <h1
        id="collection-title"
        className="font-serif text-[30px] font-normal leading-[1.06] tracking-[-0.01em] md:text-[32px] lg:text-[40px]"
      >
        {variant === "mine"
          ? "My Collection"
          : variant === "preview"
            ? "Your collection, as shared"
            : owner
              ? `${owner}’s collection`
              : "Shared Collection"}
      </h1>
    </div>
  );
}
