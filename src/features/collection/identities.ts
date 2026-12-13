import { visibleAlias } from "../catalog/display.ts";
import { styles, type Form } from "../catalog/schema.ts";

export type Identity = {
  id: string;
  name: string;
  alias?: string;
  alter: boolean;
  letter: string;
  forms: Form[];
};

const styleOrder = new Map<string, number>(styles.map((s, i) => [s, i]));
export const isAlter = (form: Form) => form.style.startsWith("AC");

export function letterFor(name: string) {
  const first = name.normalize("NFD").charAt(0).toLocaleUpperCase("en");
  return /[A-Z]/.test(first) ? first : "#";
}

/** Groups playable forms by stable identity ID. Alter identities stay separate records. */
export function groupIdentities(forms: readonly Form[]): Identity[] {
  const byId = new Map<string, Form[]>();
  for (const form of forms) {
    const list = byId.get(form.identityId);
    if (list) list.push(form);
    else byId.set(form.identityId, [form]);
  }
  const identities: Identity[] = [];
  for (const [id, list] of byId) {
    const sorted = [...list].sort(
      (a, b) => (styleOrder.get(a.style) ?? 9) - (styleOrder.get(b.style) ?? 9),
    );
    const lead = sorted[0];
    identities.push({
      id,
      name: lead.name,
      alias: lead.alias,
      alter: isAlter(lead),
      letter: letterFor(lead.name),
      forms: sorted,
    });
  }
  return identities.sort(
    (a, b) =>
      a.name.localeCompare(b.name, "en") ||
      Number(a.alter) - Number(b.alter) ||
      (a.alias ?? "").localeCompare(b.alias ?? "", "en"),
  );
}

export type Section<T> = { letter: string; items: T[] };

export function sectionByLetter<T>(
  items: readonly T[],
  letterOf: (item: T) => string,
) {
  const sections: Section<T>[] = [];
  for (const item of items) {
    const letter = letterOf(item);
    const last = sections.at(-1);
    if (last?.letter === letter) last.items.push(item);
    else sections.push({ letter, items: [item] });
  }
  return sections;
}

export function formLabel(form: Form, styleLabel: string) {
  const alias = visibleAlias(form);
  return `${form.name}${alias ? ` (${alias})` : ""} · ${styleLabel}`;
}

/** Resolves a form ID to its identity ID using the catalog. Unknown forms resolve to undefined. */
export function identityLookup(forms: readonly Form[]) {
  const map = new Map(forms.map((form) => [form.id, form.identityId]));
  return (formId: string) => map.get(formId);
}

/**
 * "Lowest completion" order: the share of a companion's forms that is owned, ascending, then by name.
 * It is a ratio, so one of two forms owned (50%) sorts before two of three (67%).
 */
export function byLowestCompletion(
  identities: readonly Identity[],
  owned: (formId: string) => boolean,
): Identity[] {
  const ratio = (identity: Identity) =>
    identity.forms.filter((form) => owned(form.id)).length /
    identity.forms.length;
  return [...identities].sort(
    (a, b) => ratio(a) - ratio(b) || a.name.localeCompare(b.name, "en"),
  );
}
