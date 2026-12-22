import { elementPaths, weaponPaths } from "../../components/icon-paths.ts";
import { styleLabels, type Form } from "../catalog/schema.ts";

/** One identity in the roster with the exact forms a player can choose. */
export type Group = { id: string; forms: Form[]; head: Form };

const fold = (text: string) => text.toLocaleLowerCase("en");

export const searchTerms = (query: string) =>
  fold(query).split(/\s+/).filter(Boolean);

const nameText = (form: Form) =>
  fold(`${form.name} ${form.alias ?? ""} ${form.identityId}`);

/** What the catalog records about a form, as words: style, elements, weapon and Light or Shadow. */
const traitWords = (form: Form) =>
  searchTerms(
    [
      form.style,
      styleLabels[form.style],
      ...form.elements.flatMap((element) => [
        element,
        elementPaths[element]?.[0] ?? "",
      ]),
      form.weapon ?? "",
      form.weapon ? (weaponPaths[form.weapon]?.[0] ?? "") : "",
      form.lightShadow ?? "",
    ].join(" "),
  );

/**
 * How a form answers a search: "name" when every word is in its name, title or identity, "trait" when some words
 * describe it instead (fire, katana, shadow, another style), null when a word matches nothing.
 */
export function matchKind(
  form: Form,
  terms: readonly string[],
): "name" | "trait" | null {
  const name = nameText(form);
  const rest = terms.filter((term) => !name.includes(term));
  if (!rest.length) return "name";
  const words = traitWords(form);
  return rest.every((term) => words.some((word) => word.startsWith(term)))
    ? "trait"
    : null;
}

/** The groups that answer a search, with only their matching forms. Name matches come first, so Enter picks a name. */
export function searchRoster(
  groups: readonly Group[],
  terms: readonly string[],
  accepts: (form: Form) => boolean,
): Group[] {
  const named: Group[] = [];
  const described: Group[] = [];
  for (const group of groups) {
    let byName = false;
    const forms = group.forms.filter((form) => {
      if (!accepts(form)) return false;
      const kind = matchKind(form, terms);
      byName ||= kind === "name";
      return kind !== null;
    });
    if (forms.length) (byName ? named : described).push({ ...group, forms });
  }
  return [...named, ...described];
}
