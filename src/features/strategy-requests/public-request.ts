import { publicRequestSchema, type PublicRequest } from "./api.ts";
import { limits } from "./limits.ts";

/**
 * Client side of the public request page (P6). The capability lives only in the URL fragment. It is read with the
 * canonical `readRequestToken` in api.ts, sent only in the body of one explicit POST, and never placed in a query
 * string, a request path, a storage key, an error message or a log line. The answer is parsed with the one
 * `publicRequestSchema` in api.ts, which is strict about the public fields: a body carrying anything more is refused.
 */

/** Missing, malformed, replaced, deleted, revoked or unreadable all look the same: this request is unavailable. */
export class RequestUnavailable extends Error {
  constructor() {
    super("request-unavailable");
  }
}
/** The installation, not the link: the feature or its capability is off, fenced or still being set up. */
export class InstallationUnavailable extends Error {
  constructor() {
    super("strategy-requests-unavailable");
  }
}
/** A recoverable failure: nothing is known about the link, so the visitor may retry. */
export class TransportFailure extends Error {
  readonly limited: boolean;
  constructor(limited: boolean) {
    super(limited ? "rate-limited" : "transport-failure");
    this.limited = limited;
  }
}

export type OpenRequest = Extract<PublicRequest, { status: "open" }>;
export type PublicView =
  | { status: "open"; request: OpenRequest; constraints: string[] }
  | { status: "closed"; title: string }
  | { status: "expired"; title: string };

/** Resolves the capability. Never retries on its own, never throws a message that could carry the token. */
export async function resolveRequest(
  token: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<PublicView> {
  let response: Response;
  try {
    response = await fetcher("/api/strategy-requests/resolve", {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, guests: true }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
  } catch {
    // An aborted lookup is the page leaving, not a failure the visitor can act on.
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    throw new TransportFailure(false);
  }
  if (response.status === 404) throw new RequestUnavailable();
  if (response.status === 503) throw new InstallationUnavailable();
  if (response.status === 429) throw new TransportFailure(true);
  if (!response.ok) throw new TransportFailure(false);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new TransportFailure(false);
  }
  // A body this build cannot read is treated like any other unavailable link, and nothing of it is shown.
  const parsed = publicRequestSchema.safeParse(body);
  if (!parsed.success) throw new RequestUnavailable();
  const value = parsed.data;
  if (value.status !== "open") return value;
  return {
    status: "open",
    request: value,
    // Plain text only; anything that is not a string is dropped rather than rendered.
    constraints: value.constraints
      .filter((c): c is string => typeof c === "string" && c.length > 0)
      .slice(0, limits.constraints),
  };
}
