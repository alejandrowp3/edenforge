/**
 * Content-Security-Policy of every EdenForge document (D-S2-1 as amended in P10-A, technical plan §22.1). It began as
 * a policy for the public request page alone. Since P8/P9 the signed-in proposal reader and My contributions render
 * players inside `/requests`, and a policy belongs to the document, not to the route a client transition shows: a
 * document opened at `/` and navigated to `/requests` keeps the headers it was served with. So the one policy is
 * served with every document (`documentCspSource`); the API and the build's static files are not documents and are
 * left alone.
 *
 * `frame-src` allows exactly the player host. Everything else is the least that Next.js needs on this page, measured
 * in a browser against the production build rather than guessed (docs/strategy-requests-public-page.md): the App
 * Router writes inline bootstrap scripts and the page uses inline styles, and the project has no nonce
 * infrastructure, so `script-src` and `style-src` keep `'unsafe-inline'`. The policy still closes the routes that
 * matter for a page that holds a capability: no other frame, no outbound connection, no other image host, no plugin,
 * no re-basing, no framing of the page.
 *
 * Report-only comes first. `EDENFORGE_REQUEST_CSP` is read when the app is built: unset or anything unrecognised
 * is `report-only`, `enforce` turns the same policy into the enforced header, `off` removes it.
 */
export type CspMode = "off" | "report-only" | "enforce";

/** Every document route: everything except `/api/*` and `/_next/*`. */
export const documentCspSource = "/:path((?!api/|_next/).*)";

export function requestCspMode(
  env: Record<string, string | undefined>,
): CspMode {
  const mode = env.EDENFORGE_REQUEST_CSP;
  return mode === "enforce" || mode === "off" ? mode : "report-only";
}

/** A published artwork host is the only other image origin, and only when it is an https origin without credentials. */
function artworkOrigin(env: Record<string, string | undefined>) {
  try {
    const url = new URL(env.NEXT_PUBLIC_ARTWORK_BASE_URL ?? "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

export function requestCsp(env: Record<string, string | undefined>) {
  const artwork = artworkOrigin(env);
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${artwork ? " " + artwork : ""}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src https://www.youtube-nocookie.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function requestCspHeader(env: Record<string, string | undefined>) {
  const mode = requestCspMode(env);
  if (mode === "off") return null;
  return {
    key:
      mode === "enforce"
        ? "Content-Security-Policy"
        : "Content-Security-Policy-Report-Only",
    value: requestCsp(env),
  };
}
