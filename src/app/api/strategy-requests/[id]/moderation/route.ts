import { z } from "zod";
import { accountHeader } from "../../../../../features/collection/cloud-model";
import {
  maxReviewRequestBytes,
  reviewRequestSchema,
} from "../../../../../features/strategy-requests/review-api";
import { readBoundedJson, shareReply } from "../../../../../server/share-http";
import {
  strategyFailure,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../../server/strategy-requests/http";
import { runReviewCommand } from "../../../../../server/strategy-requests/review";
import { withStrategyRequest } from "../../../../../server/strategy-requests/service";

/**
 * Hide, restore, block, unblock, and the two per-proposal markers.
 *
 * Blocking names a stable handle, which the server turns into the identity it
 * stands for: moderation follows the account, never the alias, and the account
 * itself never travels. Hiding, restoring, blocking and unblocking reuse the
 * merged request command, so they keep its receipts, expected revisions,
 * quotas and recovery fencing unchanged.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const id = z.uuid().safeParse((await context.params).id);
    if (!id.success) return shareReply({ error: "request-unavailable" }, 404);
    const parsed = reviewRequestSchema.safeParse(
      await readBoundedJson(request, maxReviewRequestBytes),
    );
    if (!parsed.success) return shareReply({ error: "invalid-request" }, 400);
    if (parsed.data.command.operation.requestId !== id.data)
      return shareReply({ error: "invalid-request" }, 400);
    const expected = request.headers.get(accountHeader);
    if (!expected) return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withStrategyRequest(request, expected, (tx, account) =>
        runReviewCommand(tx, account, parsed.data.command),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
