import { visibleAlias } from "../catalog/display.ts";
import { styleLabels, type Form } from "../catalog/schema.ts";
import type { StrategySnapshot } from "./schema.ts";
import { formAvailability, type FormAvailability } from "./status.ts";

type Owned = Extract<FormAvailability, { ownership: "owned" }>;

/** One shared form as the inspector shows it. */
export type InspectedForm = {
  formId: string;
  /** `null`: shared, but this catalog version no longer carries the form. */
  form: Form | null;
  /** What the row is called: the catalog's name, or the raw id when it has none. */
  name: string;
  /** An Alter's own name, shown beside the character's. */
  alias: string | null;
  availability: Owned;
  /** Folded text the search matches against. */
  haystack: string;
};

/** Case, accents, width variants and repeated spaces never decide a match. */
export function foldSearchText(text: string) {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Every form of the snapshot, in the snapshot's own order, one row each —
 * including forms the catalog no longer has, which stay in the snapshot and so
 * stay in the inspection. A read-only view: the snapshot is never copied into
 * anything that is later published, sorted or edited.
 */
export function inspectSnapshot(
  snapshot: StrategySnapshot,
  catalog: ReadonlyMap<string, Form>,
): readonly InspectedForm[] {
  return snapshot.forms.map((entry) => {
    const form = catalog.get(entry.formId) ?? null;
    // Always "owned": the entry is in the snapshot by construction.
    const availability = formAvailability(
      snapshot,
      entry.formId,
      catalog,
    ) as Owned;
    return {
      formId: entry.formId,
      form,
      // The character's name always shows, so a search for it never lists a
      // row that only says the Alter's name; the style tells forms apart.
      name: form ? form.name : entry.formId,
      alias: (form && visibleAlias(form)) ?? null,
      availability,
      haystack: foldSearchText(
        [
          form?.name,
          form?.alias,
          form ? styleLabels[form.style] : null,
          entry.formId,
          entry.formId.replace(/-/g, " "),
        ]
          .filter(Boolean)
          .join(" "),
      ),
    };
  });
}

/**
 * The rows a search shows. Every word of the query has to appear; an empty
 * query shows everything. Filtering only decides what is listed — the
 * snapshot, its count and its disclosure are untouched.
 */
export function matchInspected(
  rows: readonly InspectedForm[],
  query: string,
): readonly InspectedForm[] {
  const words = foldSearchText(query).split(" ").filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) =>
    words.every((word) => row.haystack.includes(word)),
  );
}
