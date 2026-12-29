import { z } from "zod";
import {
  maxResolveRequestBytes,
  requestTokenPattern,
} from "../../../../features/strategy-requests/api";
import { openDatabase } from "../../../../server/db/connection";
import { bridgeRuntime } from "../../../../server/db/capability";
import { readBoundedJson, shareReply } from "../../../../server/share-http";
import {
  strategyLimited,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../server/strategy-requests/http";
import { perMinute } from "../../../../server/strategy-requests/limiter";
import {
  resolveStrategyRequest,
  strategyAcceptsGuests,
  StrategyFailure,
} from "../../../../server/strategy-requests/service";

const tokenInput = z.strictObject({
  token: z.string().regex(requestTokenPattern),
  // Asked for by name: a page from before guests refuses a field it did not
  // expect, so its answer has to stay the one it knows.
  guests: z.literal(true).optional(),
});
const allowLookup = perMinute(30, 240);

/**
 * Anonymous. The token travels in the body, never in the URL, so it cannot
 * reach a path, a query string, an analytics event or an access log. Every
 * missing, replaced, deleted, expired-owner, fenced or malformed link gets the
 * same 404; closed and expired requests are states of a link that still works.
 */
export async function POST(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  if (!allowLookup(request)) return strategyLimited();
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
      const { token, guests } = parsed.data;
      const found = await resolveStrategyRequest(tx, token);
      return found?.status === "open" && guests
        ? { ...found, acceptsGuests: await strategyAcceptsGuests(tx, token) }
        : found;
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
