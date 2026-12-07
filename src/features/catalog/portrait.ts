import type { Catalog, Form } from "./schema";

/** A catalog key stays independent of the public asset provider and can be disabled. */
export type ArtworkVariant = "thumbnail" | "card" | "artwork";

export function portraitSource(
  form: Form,
  catalog: Catalog,
  variant: ArtworkVariant = "thumbnail",
): string | null {
  if (
    !form.portrait ||
    form.portrait.disabled ||
    process.env.NEXT_PUBLIC_ARTWORK_DISABLED === "true"
  )
    return null;
  const suffix = variant === "thumbnail" ? "" : "." + variant;
  if (catalog.scope === "local")
    return (
      "/local-catalog/portraits/" +
      form.id +
      suffix +
      ".webp?v=" +
      catalog.version
    );
  if (!form.portrait.assetKey)
    return "/portraits/" + form.id + suffix + ".webp?v=" + catalog.version;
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
      form.portrait.assetKey + suffix + ".webp?v=" + form.portrait.revision,
      base,
    ).href;
  } catch {
    return null;
  }
}

/** Card and artwork renditions exist only in the local catalog; every other catalog keeps its thumbnail. */
export function renditionSource(
  form: Form,
  catalog: Catalog,
  variant: ArtworkVariant,
) {
  return portraitSource(
    form,
    catalog,
    catalog.scope === "local" ? variant : "thumbnail",
  );
}
