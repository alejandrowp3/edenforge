import type { Form } from "./schema.ts";

/**
 * The alias that may be shown for a form. Only Alter forms carry a visible alias: it is their title.
 * Any other alias is a search term only, for example a name the official Global text does not use yet,
 * so it is never displayed. It stays in the catalog, so this does not hide it from the data itself.
 */
export function visibleAlias(
  form: Pick<Form, "alias" | "style">,
): string | undefined {
  return form.style.startsWith("AC") ? form.alias : undefined;
}
