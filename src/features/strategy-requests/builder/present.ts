import { portraitSource } from "../../catalog/portrait.ts";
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
  const detail = form.alias ?? styleLabels[form.style];
  return {
    formId,
    known: true,
    name: form.name,
    full: `${formTitle(form)}, ${styleLabels[form.style]}`,
    detail,
    element: form.elements[0],
    portrait: portraitSource(form, catalog, "thumbnail"),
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
