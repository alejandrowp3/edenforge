import type { ReactNode } from "react";
import Link from "next/link";
import { catalogStatus, reviewedOn } from "../catalog/status";

export type CollectionVariant = "mine" | "preview" | "shared";

export const collectionRosterRow = "flex min-w-0 items-start gap-2";
export const collectionSection = "flex min-w-0 flex-col gap-2.5";

export function recordGrid(density: "compact" | "comfortable") {
  return density === "compact"
    ? "grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(310px,100%),1fr))]"
    : "grid gap-3.5 md:gap-5 [grid-template-columns:repeat(auto-fill,minmax(min(600px,100%),1fr))]";
}

/** Over the line below it, whose tall switch reaches up behind this one on a phone. */
export const collectionToolbar =
  "ef-toolbar sticky top-0 z-[5] bg-[color-mix(in_oklab,var(--ef-canvas)_94%,transparent)] backdrop-blur-sm";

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
        className="font-serif text-[30px] leading-[1.06] tracking-[-0.01em] md:text-[32px] lg:text-[40px]"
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

/** How far the catalog has been checked. Known before the catalog itself, so the placeholder shows it too. */
export function CatalogNote() {
  return (
    <p className="font-sans text-small text-text-3">
      Catalog partial, reviewed {reviewedOn(catalogStatus.reviewed)} against
      game version {catalogStatus.gameVersion}.{" "}
      <Link
        href="/credits#accuracy"
        className="underline underline-offset-2 hover:text-text"
      >
        What is checked
      </Link>
    </p>
  );
}

/** The first-visit notice under the title. */
export function FirstVisit({ action }: { action: ReactNode }) {
  return (
    <section className="ef-onboarding flex flex-wrap items-center justify-between gap-1 text-sm text-text-2">
      <p>Use + to record ownership. Open a portrait to see progression.</p>
      {action}
    </section>
  );
}
