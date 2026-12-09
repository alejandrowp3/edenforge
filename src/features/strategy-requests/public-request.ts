import { z } from "zod";
import { requestFragment, requestTokenPattern } from "./api.ts";
import { limits } from "./limits.ts";
import { snapshotSchema } from "./schema.ts";

/**
 * What the real resolver sends. P3's `publicRequestSchema` in api.ts is not used: it types `expiresAt` as a UTC
 * "Z" timestamp, but `edenforge.resolve_strategy_request` returns the timestamptz as jsonb, which PostgreSQL writes with
 * microseconds and a numeric offset ("2027-01-08T12:34:56.789012+00:00"). Parsing the real answer with it would show
 * every open request as unavailable. The requester API is not modified here; this parser accepts the real shape and
 * stays strict about everything else, so a body that carries anything beyond the public fields is refused.
 */
const instant = z.iso.datetime({ offset: true });
const publicRequestSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("open"),
    id: z.uuid(),
    title: z.string(),
    description: z.string(),
    constraints: z.array(z.unknown()),
    videos: z.array(z.unknown()),
    snapshot: snapshotSchema,
    snapshotVersion: z.number().int().min(1).max(2_147_483_647),
    expiresAt: instant,
  }),
  z.strictObject({ status: z.literal("closed"), title: z.string() }),
  z.strictObject({ status: z.literal("expired"), title: z.string() }),
]);
type PublicRequest = z.infer<typeof publicRequestSchema>;

/**
 * Client side of the public request page (P6). The capability lives only in the URL fragment. It is read here, sent
 * only in the body of one explicit POST, and never placed in a query string, a request path, a storage key, an
 * error message or a log line.
 */

/** `#r=<32 base64url characters>` and nothing else: no extra parameters, no trailing text. */
export function readRequestToken(hash: string): string | null {
  if (!hash.startsWith(requestFragment)) return null;
  const token = hash.slice(requestFragment.length);
  return requestTokenPattern.test(token) ? token : null;
}

/** The only way a link is written: the capability stays in the fragment. */
export const requestLinkFor = (token: string) => `/r${requestFragment}${token}`;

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
      body: JSON.stringify({ token }),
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
