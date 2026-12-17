// Turns the wiki's Connection column ("Yuna (Another Style)", "Yukino (Alter)") into a character form ID.
// The wiki names a character and, in brackets, the style. A name with no brackets is the Normal Style.

export type FormRef = { id: string; name: string; style: string };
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

export function formResolver(forms: FormRef[]): FormResolver {
  const byKey = new Map<string, FormRef[]>();
  for (const form of forms)
    byKey.set(`${form.name}|${form.style}`, [
      ...(byKey.get(`${form.name}|${form.style}`) ?? []),
      form,
    ]);
  return (connection) => {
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
