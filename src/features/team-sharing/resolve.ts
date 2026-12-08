import { resolvedTeamSchema, type ResolvedTeam } from "./api.ts";

/** The generic "closed" outcome: missing, malformed, expired, revoked or unreadable all look the same. */
export class Closed extends Error {}
export class Busy extends Error {
  constructor(readonly limited: boolean) {
    super("busy");
  }
}

/** The fragment never reaches the server on page load; the token is sent only by this explicit POST. */
export async function resolveShare(
  token: string,
  signal: AbortSignal,
): Promise<ResolvedTeam> {
  const response = await fetch("/api/team-shares/resolve", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });
  if (response.status === 404) throw new Closed();
  if (!response.ok) throw new Busy(response.status === 429);
  const parsed = resolvedTeamSchema.safeParse(await response.json());
  // A snapshot this build cannot read is treated like any other unavailable link.
  if (!parsed.success) throw new Closed();
  return parsed.data;
}
