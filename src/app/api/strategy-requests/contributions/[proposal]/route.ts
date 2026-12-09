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
import { strategyContributionSnapshot } from "../../../../../server/strategy-requests/contributor";

/**
 * One of the signed-in author's own proposals, with the request snapshot it can
 * be rebased onto.
 *
 * The proposal is the capability: no link token is accepted or needed here, so
 * an author can resume an edit after the requester replaced the link. Another
 * account's proposal is simply not found.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ proposal: string }> },
) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const proposal = z.uuid().safeParse((await context.params).proposal);
    if (!proposal.success) return shareReply({ error: "not-found" }, 404);
    const account = await verifiedAccount();
    if (!account) return shareReply({ error: "session-expired" }, 401);
    if (request.headers.get(accountHeader) !== account.id)
      return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withCollectionSession(
        async () => ({ user: account }),
        (tx, id) => strategyContributionSnapshot(tx, id, proposal.data),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
