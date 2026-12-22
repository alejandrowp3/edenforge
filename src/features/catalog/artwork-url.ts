const SELF = "https://self.invalid";

/**
 * Address of a published artwork file under NEXT_PUBLIC_ARTWORK_BASE_URL: an https origin, or a path on this site
 * ("/art/") for files that ship with the deployment. Null when the base is missing or not one of those.
 * `allowLocalhost` accepts a local http server for development.
 */
export function artworkUrl(
  file: string,
  { allowLocalhost = false } = {},
): string | null {
  const raw = process.env.NEXT_PUBLIC_ARTWORK_BASE_URL ?? "";
  const sameSite = raw.startsWith("/");
  if (raw.startsWith("//") || raw.includes("\\")) return null;
  try {
    const base = new URL(raw, sameSite ? SELF : undefined);
    const local = allowLocalhost && base.hostname === "localhost";
    if (
      (base.protocol !== "https:" && !local) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      return null;
    if (!base.pathname.endsWith("/")) base.pathname += "/";
    const url = new URL(file, base);
    return sameSite ? url.pathname + url.search : url.href;
  } catch {
    return null;
  }
}
