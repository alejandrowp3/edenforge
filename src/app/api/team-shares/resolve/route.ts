import { z } from "zod";
import { shareTokenPattern } from "../../../../features/team-sharing/api";
import { openDatabase } from "../../../../server/db/connection";
import { readShareRequest, shareReply } from "../../../../server/share-http";
import {
  sharingUnavailable,
  teamSharingEnabled,
} from "../../../../server/team-sharing/http";
import { resolveTeamShare } from "../../../../server/team-sharing/service";

const tokenInput = z.strictObject({
  token: z.string().regex(shareTokenPattern),
});
// Instance-local protection supplements the unguessable token and indexed lookup. It is per warm
// instance, not an aggregate budget; the global cap also bounds the map if client identifiers vary.
let windowStarted = 0;
let total = 0;
const clients = new Map<string, number>();
function allowLookup(request: Request) {
  const now = Date.now();
  if (now - windowStarted >= 60_000) {
    windowStarted = now;
    total = 0;
    clients.clear();
  }
  const client =
    (process.env.VERCEL === "1" &&
      request.headers
        .get("x-vercel-forwarded-for")
        ?.split(",")[0]
        ?.trim()
        .slice(0, 64)) ||
    "local";
  const count = clients.get(client) ?? 0;
  if (total >= 240 || count >= (client === "local" ? 120 : 30)) return false;
  total++;
  clients.set(client, count + 1);
  return true;
}

/** Anonymous. Every missing, expired, revoked, fenced or malformed link gets the same 404. */
export async function POST(request: Request) {
  if (!teamSharingEnabled()) return sharingUnavailable();
  if (!allowLookup(request)) {
    const response = shareReply({ error: "rate-limited" }, 429);
    response.headers.set("Retry-After", "60");
    return response;
  }
  const unavailable = () => shareReply({ error: "unavailable" }, 404);
  const parsed = tokenInput.safeParse(await readShareRequest(request));
  if (!parsed.success) return unavailable();
  const connection = openDatabase("EDENFORGE_DATABASE_URL");
  try {
    const result = await connection.db.transaction((tx) =>
      resolveTeamShare(tx, parsed.data.token),
    );
    return result ? shareReply(result) : unavailable();
  } catch {
    console.warn("edenforge.team_shares.resolve_unavailable");
    return shareReply({ error: "team-share-unavailable" }, 503);
  } finally {
    await connection.close();
  }
}
