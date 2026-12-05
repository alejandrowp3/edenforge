import { styleLabels, type Catalog, type Form } from "../catalog/schema.ts";
import { progressFor } from "../collection/model.ts";
import type { CollectionAvailability, TeamOwnership } from "./composition.ts";

export const ownershipText: Record<
  TeamOwnership,
  { label: string; short: string }
> = {
  owned: { label: "Owned", short: "Owned" },
  unowned: { label: "Not owned", short: "Not owned" },
  "not-recorded": {
    label: "Not recorded as owned",
    short: "Not recorded",
  },
  unknown: { label: "Ownership unknown", short: "Unknown" },
};

/** Same four states as the composition summary, for any catalog form. */
export function ownershipFor(
  source: CollectionAvailability,
  form: Form | undefined,
): TeamOwnership {
  if (source.status !== "available" || !form) return "unknown";
  const progress = progressFor(source.collection, form.id);
  return progress ? (progress.owned ? "owned" : "unowned") : "not-recorded";
}

export const isAlter = (form: Form) => form.style.startsWith("AC");

/** Name for lists. Alters carry their alias because the base name alone is ambiguous. */
export function formTitle(form: Form) {
  return form.alias && isAlter(form)
    ? `${form.name} · ${form.alias}`
    : form.name;
}

export function formLabel(form: Form) {
  return `${formTitle(form)}, ${styleLabels[form.style]}`;
}

export const elementOf = (form: Form) =>
  form.elements.find((value) => value !== "none") ?? form.elements[0];

export function portraitSource(form: Form, catalog: Catalog) {
  if (!form.portrait) return null;
  const root =
    catalog.scope === "local" ? "/local-catalog/portraits" : "/portraits";
  return `${root}/${form.id}.webp?v=${catalog.version}`;
}

export const purposes = [
  "Superboss",
  "Farming",
  "Another Dungeon",
  "Story progression",
  "Element / Zone",
  "General purpose",
] as const;
