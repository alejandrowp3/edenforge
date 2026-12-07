import type { Catalog, Form } from "./schema";

/** A catalog key stays independent of the public asset provider and can be disabled. */
export function portraitSource(form: Form, catalog: Catalog): string | null {
  if (
    !form.portrait ||
    form.portrait.disabled ||
    process.env.NEXT_PUBLIC_ARTWORK_DISABLED === "true"
  )
    return null;
  if (catalog.scope === "local")
    return "/local-catalog/portraits/" + form.id + ".webp?v=" + catalog.version;
  if (!form.portrait.assetKey)
    return "/portraits/" + form.id + ".webp?v=" + catalog.version;
  try {
    const base = new URL(process.env.NEXT_PUBLIC_ARTWORK_BASE_URL ?? "");
    if (
      base.protocol !== "https:" ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      return null;
    if (!base.pathname.endsWith("/")) base.pathname += "/";
    return new URL(
      form.portrait.assetKey + ".webp?v=" + form.portrait.revision,
      base,
    ).href;
  } catch {
    return null;
  }
}
