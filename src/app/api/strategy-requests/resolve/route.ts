import { z } from "zod";
import {
  maxResolveRequestBytes,
  requestTokenPattern,
} from "../../../../features/strategy-requests/api";
import { openDatabase } from "../../../../server/db/connection";
import { bridgeRuntime } from "../../../../server/db/capability";
import { readBoundedJson, shareReply } from "../../../../server/share-http";
import {
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../server/strategy-requests/http";
import {
  resolveStrategyRequest,
  StrategyFailure,
} from "../../../../server/strategy-requests/service";

const tokenInput = z.strictObject({
  token: z.string().regex(requestTokenPattern),
});
// Instance-local protection supplements the unguessable token and the indexed
// lookup. It is per warm instance, not an aggregate budget; the global cap also
// bounds the map if client identifiers vary.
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

/**
 * Anonymous. The token travels in the body, never in the URL, so it cannot
 * reach a path, a query string, an analytics event or an access log. Every
 * missing, replaced, deleted, expired-owner, fenced or malformed link gets the
 * same 404; closed and expired requests are states of a link that still works.
 */
export async function POST(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  if (!allowLookup(request)) {
    const response = shareReply({ error: "rate-limited" }, 429);
    response.headers.set("Retry-After", "60");
    return response;
  }
  const unavailable = () => shareReply({ error: "request-unavailable" }, 404);
  const parsed = tokenInput.safeParse(
    await readBoundedJson(request, maxResolveRequestBytes),
  );
  if (!parsed.success) return unavailable();
  // Opening the connection is inside the boundary too: a missing or unreachable
  // database is an unavailable installation, never an unhandled failure.
  let connection: ReturnType<typeof openDatabase> | null = null;
  try {
    connection = openDatabase("EDENFORGE_DATABASE_URL");
    const result = await connection.db.transaction(async (tx) => {
      await tx.execute(bridgeRuntime);
      return resolveStrategyRequest(tx, parsed.data.token);
    });
    return result ? shareReply(result) : unavailable();
  } catch (error) {
    if (error instanceof StrategyFailure && error.code !== "unexpected")
      return shareReply({ error: error.code }, error.status);
    console.warn("edenforge.strategy_requests.resolve_unavailable");
    return shareReply({ error: "strategy-requests-unavailable" }, 503);
  } finally {
    await connection?.close();
  }
}
