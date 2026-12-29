import { visibleAlias } from "../catalog/display.ts";
import { portraitSource } from "../catalog/portrait.ts";
import { styleLabels, type Catalog, type Form } from "../catalog/schema.ts";
import type { SnapshotIndex } from "./builder/snapshot-index.ts";
import type { StrategySnapshot } from "./schema.ts";
import { fold, searchTerms } from "../team-builder/roster-search.ts";
import { availabilityOf, notMarked, starOf } from "./status.ts";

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
  /** Only known from the team the requester uses, not recorded as owned. */
  inTeam?: boolean;
  /** The recorded values themselves, for the mosaic's badges. Null when unknown or not disclosed. */
  badges: {
    awakened: boolean | null;
    rarity: number | null;
    points: number | null;
  };
  /** One sentence for assistive technology. */
  label: string;
};

export const awakeningLabel = {
  awakened: "Awakened",
  "awakened-unconfirmed": "Awakened, not confirmed",
  "awakened-not-eligible": "Awakening recorded, catalog lists none",
  "eligible-not-awakened": "Not awakened",
  "not-awakened-eligibility-unknown": "Not awakened",
  "not-eligible": "No awakening",
  unknown: "Awakening unknown",
} as const;

const byName = (a: CollectionTile, b: CollectionTile) =>
  a.name.localeCompare(b.name, "en") || a.formId.localeCompare(b.formId);

function sharedTile(
  entry: StrategySnapshot["forms"][number],
  forms: ReadonlyMap<string, Form>,
  catalog: Catalog,
  disclosed: boolean,
): CollectionTile {
  const form = forms.get(entry.formId);
  // The entry is already in hand: no second scan of the snapshot per tile (S1a).
  const status = availabilityOf(entry, entry.formId, forms);
  // `owned` is the only branch here: every listed form is shared as owned.
  const owned = status.ownership === "owned" ? status : null;
  const star = starOf(entry, form, disclosed);
  const awakening =
    star === false && entry.awakened === null
      ? notMarked
      : owned
        ? awakeningLabel[owned.awakening]
        : awakeningLabel.unknown;
  const rarity = entry.rarity !== null ? `${entry.rarity}★` : "Rarity unknown";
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
      awakened: star,
      rarity: entry.rarity,
      points: entry.points,
    },
    label: `${name}, ${detail}. ${awakening}. ${rarity}. ${points}.`,
  };
}

/** A character the requester said nothing about, with the reason it is offered all the same. */
function otherTile(form: Form, catalog: Catalog, said: string): CollectionTile {
  const detail = visibleAlias(form) ?? styleLabels[form.style];
  return {
    formId: form.id,
    known: true,
    name: form.name,
    detail,
    element: form.elements[0],
    portrait: portraitSource(form, catalog, "thumbnail"),
    awakening: awakeningLabel.unknown,
    rarity: "Rarity unknown",
    points: "Points unknown",
    style: form.style,
    badges: { awakened: null, rarity: null, points: null },
    label: `${form.name}, ${detail}. ${said}`,
  };
}

export function buildCollectionTiles(
  snapshot: StrategySnapshot,
  catalog: Catalog,
): CollectionTile[] {
  const forms = new Map<string, Form>(catalog.forms.map((f) => [f.id, f]));
  return snapshot.forms
    .map((entry) =>
      sharedTile(entry, forms, catalog, snapshot.disclosure.stellar),
    )
    .sort(byName);
}

/**
 * The characters to build with. The ones a helper would reach for come first: awakened, then the most Light or Shadow
 * points. `others` is everybody else in the game: to use, when the request welcomes them, or to find out that someone
 * looked for by name is not among theirs.
 */
export function pickerTiles(
  snapshot: StrategySnapshot,
  catalog: Catalog,
  index: Pick<SnapshotIndex, "forms" | "teamOnly">,
): { theirs: CollectionTile[]; others: CollectionTile[] } {
  const inTeam = new Set(index.teamOnly);
  const strength = (tile: CollectionTile) =>
    (tile.badges.awakened ? 1000 : 0) + (tile.badges.points ?? 0);
  return {
    theirs: [
      ...buildCollectionTiles(snapshot, catalog),
      ...catalog.forms
        .filter((form) => inTeam.has(form.id))
        .map((form) => ({
          ...otherTile(form, catalog, "In their team."),
          inTeam: true,
        })),
    ].sort((a, b) => strength(b) - strength(a) || byName(a, b)),
    others: catalog.forms
      .filter((form) => !index.forms.has(form.id) && !inTeam.has(form.id))
      .map((form) => otherTile(form, catalog, "Not on their list."))
      .sort(byName),
  };
}

/** Enough to start picking without scrolling past everyone; the rest is one press away, and counted on it. */
export const tilesAtFirst = 48;

/** Every word typed must appear in the name, the alias or the style, which can be typed as its badge: "anabel as". */
export function filterTiles(
  tiles: readonly CollectionTile[],
  query: string,
  element = "",
): CollectionTile[] {
  const terms = searchTerms(query);
  return tiles.filter((tile) => {
    if (element && tile.element !== element) return false;
    const text = fold(
      `${tile.name} ${tile.detail} ${tile.style ? `${tile.style} ${styleLabels[tile.style]}` : ""}`,
    );
    return terms.every((term) => text.includes(term));
  });
}
