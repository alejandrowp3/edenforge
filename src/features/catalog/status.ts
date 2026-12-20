// What the app says about how far the catalog has been checked. Read from the same manifest as the Sources and
// Credits page, so the two cannot disagree. The manifest is small; the catalog itself is not imported here.
import manifest from "../../../data/catalog-manifest.v1.json" with { type: "json" };

export const catalogStatus = {
  reviewed: manifest.reviewDate,
  gameVersion: manifest.reviewedThrough,
};

export const reviewedOn = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
