import { visibleAlias } from "../../catalog/display.ts";
import { portraitSource, renditionSource } from "../../catalog/portrait.ts";
import { styleLabels, type Catalog, type Form } from "../../catalog/schema.ts";
import { formTitle } from "../../team-builder/present.ts";
import { awakeningLabel } from "../public-collection.ts";
import type { FormAvailability } from "../status.ts";

/**
 * How one form id reads in the builder. An id this build's catalog does not
 * know is kept and shown as "Unknown form" with its id: nothing about the
 * character is invented.
 */
export type FormView = {
  formId: string;
  known: boolean;
  name: string;
  /** Name with alias or style, for labels. */
  full: string;
  detail: string;
  element?: string;
  portrait: string | null;
  /** The larger picture, for a card. */
  card?: string | null;
  style?: Form["style"];
  identityId?: string;
};

export function formView(
  formId: string,
  forms: ReadonlyMap<string, Form>,
  catalog: Catalog | undefined,
): FormView {
  const form = forms.get(formId);
  if (!form || !catalog)
    return {
      formId,
      known: false,
      name: "Unknown form",
      full: `Unknown form (${formId})`,
      detail: formId,
      portrait: null,
    };
  const detail = visibleAlias(form) ?? styleLabels[form.style];
  return {
    formId,
    known: true,
    name: form.name,
    full: `${formTitle(form)}, ${styleLabels[form.style]}`,
    detail,
    element: form.elements[0],
    portrait: portraitSource(form, catalog, "thumbnail"),
    card: renditionSource(form, catalog, "card"),
    style: form.style,
    identityId: form.identityId,
  };
}

/** Only what the requester disclosed; anything else reads "unknown", never "no" or zero. */
export function availabilityText(status: FormAvailability) {
  if (status.ownership !== "owned")
    return { shared: false, awakening: null, detail: null };
  return {
    shared: true,
    awakening: awakeningLabel[status.awakening],
    detail: `${status.rarity !== null ? `${status.rarity}★` : "Rarity unknown"} · ${status.points !== null ? `${status.points} points` : "Points unknown"}`,
  };
}

/**
 * The acting characters a strategy can name, read from the live formation on
 * every render (P8-B). A filled slot carries what the builder already shows for
 * it; a form this catalog does not know stays a filled slot with no name (the
 * chip reads "Slot N"), never "empty"; an empty slot is marked empty. Steps keep
 * their slot numbers whatever happens to the formation.
 */
export function actorOptions(
  slots: readonly (string | null)[],
  forms: ReadonlyMap<string, Form>,
  catalog: Catalog | undefined,
): {
  slot: number;
  name?: string;
  portrait?: string;
  element?: string;
  empty?: boolean;
}[] {
  return slots.map((formId, slot) => {
    if (!formId) return { slot, empty: true };
    const view = formView(formId, forms, catalog);
    if (!view.known) return { slot };
    return {
      slot,
      name: view.name,
      ...(view.portrait ? { portrait: view.portrait } : {}),
      ...(view.element ? { element: view.element } : {}),
    };
  });
}
