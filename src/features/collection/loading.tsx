"use client";
import { CollectionHeading, type CollectionVariant } from "./layout";
import { usePreferences } from "./preferences";

/** Reserve the same header and first row while the validated catalog arrives. */
export function CollectionLoading({
  message,
  variant = "mine",
}: {
  message: string;
  variant?: CollectionVariant;
}) {
  const grid = usePreferences((state) => state.view === "grid");
  return (
    <div className="ef-volume">
      <p role="status" className="sr-only">
        {message}
      </p>
      <div className="ef-title">
        <CollectionHeading variant={variant} />
      </div>
      <div
        aria-hidden
        className="mb-12 h-16 rounded-md bg-skeleton max-lg:h-28"
      />
      <div aria-hidden className={grid ? "ef-gallery" : "grid gap-3"}>
        {Array.from({ length: 12 }, (_, i) => (
          <div
            key={i}
            className={
              grid
                ? "aspect-[3/4] rounded-lg bg-skeleton"
                : "h-16 rounded-md bg-skeleton"
            }
          />
        ))}
      </div>
    </div>
  );
}
