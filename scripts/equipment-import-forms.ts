// Turns the wiki's Connection column ("Yuna (Another Style)", "Yukino (Alter)") into a character form ID.
// The wiki names a character and, in brackets, the style. A name with no brackets is the Normal Style.

export type FormRef = {
  id: string;
  name: string;
  alias?: string;
  style: string;
};
export type FormResolver = (connection: string) => {
  formId?: string;
  reason?: string;
};

const styleByTag: Record<string, string> = {
  "Another Style": "AS",
  Alter: "AC",
  "Extra Style": "ES",
};

/** The style code a Connection names, or undefined when a bracket is not a style we know. */
export function connectionStyle(connection: string): string | undefined {
  const tags = [...connection.matchAll(/\(([^)]*)\)/g)].map((m) =>
    m[1]!.trim(),
  );
  if (tags.some((tag) => !(tag in styleByTag))) return undefined;
  const alter = tags.includes("Alter");
  const another = tags.includes("Another Style");
  if (alter && another) return "AC AS";
  if (alter) return "AC";
  if (another) return "AS";
  return tags.includes("Extra Style") ? "ES" : "NS";
}

/** Wiki names that differ from ours and cannot be found by name or alias. Each one was matched by element, weapon, armor and release date. */
export const wikiNameOverrides: Readonly<Record<string, string>> = {
  // The wiki calls the Alter of Necoco "Nekoko". Our catalog has it as Necoco (Alter), alias "Noble Specturr".
  Nekoko: "necoco-ac",
};

export function formResolver(
  forms: FormRef[],
  overrides: Readonly<Record<string, string>> = {},
): FormResolver {
  const byKey = new Map<string, FormRef[]>();
  const add = (name: string, form: FormRef) =>
    byKey.set(`${name}|${form.style}`, [
      ...(byKey.get(`${name}|${form.style}`) ?? []),
      form,
    ]);
  for (const form of forms) {
    add(form.name, form);
    if (form.alias && form.alias !== form.name) add(form.alias, form);
  }
  const known = new Set(forms.map((form) => form.id));
  return (connection) => {
    const forced = overrides[connection];
    if (forced)
      return known.has(forced)
        ? { formId: forced }
        : { reason: `"${connection}" points at unknown form ${forced}` };
    const style = connectionStyle(connection);
    const name = connection.replace(/\s*\(.*$/, "").trim();
    if (!name || !style)
      return { reason: `"${connection}" is not a character and style` };
    const found = byKey.get(`${name}|${style}`) ?? [];
    if (found.length === 1) return { formId: found[0]!.id };
    return {
      reason: found.length
        ? `"${connection}" matches ${found.length} forms`
        : `"${connection}" is not in the character catalog`,
    };
  };
}
