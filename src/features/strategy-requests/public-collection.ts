import { visibleAlias } from "../catalog/display.ts";
import { portraitSource } from "../catalog/portrait.ts";
import { styleLabels, type Catalog, type Form } from "../catalog/schema.ts";
import type { StrategySnapshot } from "./schema.ts";
import { availabilityOf } from "./status.ts";

/**
 * What a visitor sees of the requester's collection. Only forms the requester shared as owned are present, and
 * anything the requester did not disclose reads "unknown", never "no" or zero. A form that is absent from this list
 * says nothing about whether the requester owns it.
 */
export type CollectionTile = {
  formId: string;
  /** False when the form is not in the catalog this build loaded; it is still shown, as an unknown form. */
  known: boolean;
  name: string;
  detail: string;
  element?: string;
  portrait: string | null;
  awakening: string;
  rarity: string;
  points: string;
  style?: Form["style"];
  /** The recorded values themselves, for the mosaic's badges. Null when unknown or not disclosed. */
  badges: { awakened: boolean; rarity: number | null; points: number | null };
  /** One sentence for assistive technology. */
  label: string;
};

export type DisclosureLegend = { key: string; label: string; shown: boolean }[];

export function disclosureLegend(snapshot: StrategySnapshot): DisclosureLegend {
  return [
    { key: "stellar", label: "Awakening", shown: snapshot.disclosure.stellar },
    { key: "rarity", label: "Rarity", shown: snapshot.disclosure.rarity },
    { key: "points", label: "Points", shown: snapshot.disclosure.points },
  ];
}

export const awakeningLabel = {
  awakened: "Awakened",
  "awakened-unconfirmed": "Awakened, not confirmed",
  "awakened-not-eligible": "Awakening recorded, catalog lists none",
  "eligible-not-awakened": "Not awakened",
  "not-awakened-eligibility-unknown": "Not awakened",
  "not-eligible": "No awakening",
  unknown: "Awakening unknown",
} as const;

export function buildCollectionTiles(
  snapshot: StrategySnapshot,
  catalog: Catalog,
): CollectionTile[] {
  const forms = new Map<string, Form>(catalog.forms.map((f) => [f.id, f]));
  const tiles = snapshot.forms.map((entry): CollectionTile => {
    const form = forms.get(entry.formId);
    // The entry is already in hand: no second scan of the snapshot per tile (S1a).
    const status = availabilityOf(entry, entry.formId, forms);
    // `owned` is the only branch here: every listed form is shared as owned.
    const owned = status.ownership === "owned" ? status : null;
    const awakening = owned
      ? awakeningLabel[owned.awakening]
      : awakeningLabel.unknown;
    const rarity =
      entry.rarity !== null ? `${entry.rarity}★` : "Rarity unknown";
    const points =
      entry.points !== null ? `${entry.points} points` : "Points unknown";
    const name = form ? form.name : "Unknown form";
    const detail = form
      ? (visibleAlias(form) ?? styleLabels[form.style])
      : entry.formId;
    return {
      formId: entry.formId,
      known: Boolean(form),
      name,
      detail,
      element: form?.elements[0],
      portrait: form ? portraitSource(form, catalog, "thumbnail") : null,
      awakening,
      rarity,
      points,
      style: form?.style,
      badges: {
        awakened: entry.awakened === true,
        rarity: entry.rarity,
        points: entry.points,
      },
      label: `${name}, ${detail}. ${awakening}. ${rarity}. ${points}.`,
    };
  });
  return tiles.sort(
    (a, b) =>
      a.name.localeCompare(b.name, "en") || a.formId.localeCompare(b.formId),
  );
}

/** Large collections are revealed in steps so the page stays light; nothing is hidden from the count. */
export const tileStep = { mosaic: 240, details: 96 } as const;

/** Every word typed must appear in the name or the style/alias, so "iphi" and "iphi fire" both narrow the list. */
export function filterTiles(
  tiles: readonly CollectionTile[],
  query: string,
  element = "",
): CollectionTile[] {
  const terms = query
    .trim()
    .toLocaleLowerCase("en")
    .split(/\s+/)
    .filter(Boolean);
  return tiles.filter((tile) => {
    if (element && tile.element !== element) return false;
    const text = `${tile.name} ${tile.detail}`.toLocaleLowerCase("en");
    return terms.every((term) => text.includes(term));
  });
}

/** Below this many characters a search box is clutter. */
export const searchFrom = 24;
