import {
  guestTeamsRequestSchema,
  maxGuestRequestBytes,
} from "../../../../../features/strategy-requests/guest-api";
import { readBoundedJson, shareReply } from "../../../../../server/share-http";
import { strategyContributions } from "../../../../../server/strategy-requests/contributor";
import { withGuest } from "../../../../../server/strategy-requests/guest";
import {
  strategyFailure,
  strategyLimited,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../../server/strategy-requests/http";
import { perMinute } from "../../../../../server/strategy-requests/limiter";

const allow = perMinute(30, 240);

/** The teams this browser's secret sent. A read, but a POST: the secret never goes in an address. */
export async function POST(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  if (!allow(request)) return strategyLimited();
  try {
    const parsed = guestTeamsRequestSchema.safeParse(
      await readBoundedJson(request, maxGuestRequestBytes),
    );
    if (!parsed.success) return shareReply({ error: "invalid-request" }, 400);
    return shareReply(
      await withGuest(request, parsed.data.secret, (tx, guest) =>
        strategyContributions(tx, guest),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
