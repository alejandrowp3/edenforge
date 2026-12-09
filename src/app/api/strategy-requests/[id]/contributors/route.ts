import { z } from "zod";
import { accountHeader } from "../../../../../features/collection/cloud-model";
import { verifiedAccount } from "../../../../../server/auth";
import { withCollectionSession } from "../../../../../server/db/collection";
import { shareReply } from "../../../../../server/share-http";
import {
  strategyFailure,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../../server/strategy-requests/http";
import { strategyRequestContributors } from "../../../../../server/strategy-requests/review";

/**
 * The moderation roster of one of the owner's own requests: the stable handles
 * that have contributed, the aliases each has used, and which are blocked.
 * No account identifier, provider identity or address ever appears here.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const id = z.uuid().safeParse((await context.params).id);
    if (!id.success) return shareReply({ error: "request-unavailable" }, 404);
    const account = await verifiedAccount();
    if (!account) return shareReply({ error: "session-expired" }, 401);
    if (request.headers.get(accountHeader) !== account.id)
      return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withCollectionSession(
        async () => ({ user: account }),
        (tx, owner) => strategyRequestContributors(tx, owner, id.data),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
