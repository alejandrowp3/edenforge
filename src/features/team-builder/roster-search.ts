import { elementPaths, weaponPaths } from "../../components/icon-paths.ts";
import { styleLabels, type Form } from "../catalog/schema.ts";

/** One identity in the roster with the exact forms a player can choose. */
export type Group = { id: string; forms: Form[]; head: Form };

/** Text as a search compares it: no capitals, accents or typographic apostrophes, which few keyboards type. */
export const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[‘’]/g, "'")
    .toLocaleLowerCase("en");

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

const kinds = ["exact", "name", "trait", "inside"] as const;

/**
 * How a form answers a search: "exact" when the search is its whole name or title. Otherwise by the weakest word: "name" when a word of its name, title or identity starts with it,
 * "trait" when it describes the form (fire, katana, shadow, another style), "inside" when it is only somewhere in the
 * name ("light" in Moonlight), null when it matches nothing.
 */
export function matchKind(
  form: Form,
  terms: readonly string[],
): (typeof kinds)[number] | null {
  const whole = terms.join(" ");
  if ([form.name, form.alias].some((name) => name && fold(name) === whole))
    return "exact";
  const name = nameText(form);
  const names = name.split(/[^\p{L}\p{N}]+/u);
  const traits = traitWords(form);
  let weakest = 1;
  for (const term of terms) {
    const starts = (word: string) => word.startsWith(term);
    const kind =
      names.some(starts) || name.startsWith(term)
        ? 1
        : traits.some(starts)
          ? 2
          : name.includes(term)
            ? 3
            : null;
    if (kind === null) return null;
    weakest = Math.max(weakest, kind);
  }
  return kinds[weakest];
}

/**
 * The groups that answer a search, with only their matching forms. Names come first, so Enter picks a name; a word
 * found in the middle of a name comes last, so "light" lists Light characters before a Shadow one called Moonlight.
 */
export function searchRoster(
  groups: readonly Group[],
  terms: readonly string[],
  accepts: (form: Form) => boolean,
): Group[] {
  const ranked: Group[][] = kinds.map(() => []);
  for (const group of groups) {
    let best: number = kinds.length;
    const forms = group.forms.filter((form) => {
      const kind = accepts(form) ? matchKind(form, terms) : null;
      if (kind) best = Math.min(best, kinds.indexOf(kind));
      return kind !== null;
    });
    if (forms.length) ranked[best].push({ ...group, forms });
  }
  return ranked.flat();
}

/** Where the party's forms and identities already play. */
export type Party = {
  byForm: ReadonlyMap<string, number>;
  byIdentity: ReadonlyMap<string, number>;
};

/**
 * The form Enter picks: the first one whose character is not playing yet, or another style of the one being replaced.
 * Repeating "fire katana" would otherwise move the same character along and empty the position it had, so moving
 * someone takes choosing them in the list. A search that names someone who plays picks nobody else: "kid" is not Lokido.
 */
export function firstToPlace(
  groups: readonly Group[],
  terms: readonly string[],
  party: Party,
  position: number,
) {
  const found = groups
    .flatMap((group) => group.forms)
    .map((form) => ({ form, kind: matchKind(form, terms) }));
  const has = (kind: (typeof kinds)[number]) =>
    found.some((item) => item.kind === kind);
  const named = has("exact");
  const described = has("name") || has("trait");
  return found
    .filter(({ kind }) =>
      named ? kind === "exact" : !described || kind !== "inside",
    )
    .map(({ form }) => form)
    .find((form) => {
      const seat = party.byIdentity.get(form.identityId);
      return (
        seat === undefined || (seat === position && !party.byForm.has(form.id))
      );
    });
}
