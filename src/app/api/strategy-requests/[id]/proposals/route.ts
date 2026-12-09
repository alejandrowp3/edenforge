import { z } from "zod";
import { accountHeader } from "../../../../../features/collection/cloud-model";
import { proposalFilterSchema } from "../../../../../features/strategy-requests/review-api";
import { verifiedAccount } from "../../../../../server/auth";
import { withCollectionSession } from "../../../../../server/db/collection";
import { shareReply } from "../../../../../server/share-http";
import {
  strategyFailure,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../../server/strategy-requests/http";
import { strategyRequestProposals } from "../../../../../server/strategy-requests/review";

/**
 * The proposals of one of the owner's own requests, under All, New or Hidden.
 *
 * Moderation is applied by the database for every filter, so Hidden is the only
 * one that can return a hidden proposal or one of a blocked identity. A request
 * that belongs to someone else, never existed or was deleted is the same 404.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const id = z.uuid().safeParse((await context.params).id);
    if (!id.success) return shareReply({ error: "request-unavailable" }, 404);
    const query = new URL(request.url).searchParams;
    const filter = proposalFilterSchema.safeParse(query.get("filter") ?? "all");
    const before = query.get("before");
    const page = before === null ? undefined : z.uuid().safeParse(before);
    if (!filter.success || (page && !page.success))
      return shareReply({ error: "invalid-request" }, 400);
    const account = await verifiedAccount();
    if (!account) return shareReply({ error: "session-expired" }, 401);
    if (request.headers.get(accountHeader) !== account.id)
      return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withCollectionSession(
        async () => ({ user: account }),
        (tx, owner) =>
          strategyRequestProposals(tx, owner, id.data, filter.data, page?.data),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
