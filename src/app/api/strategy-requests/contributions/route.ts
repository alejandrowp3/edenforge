import { z } from "zod";
import { accountHeader } from "../../../../features/collection/cloud-model";
import {
  contributorRequestSchema,
  maxContributorRequestBytes,
} from "../../../../features/strategy-requests/contributor-api";
import { verifiedAccount } from "../../../../server/auth";
import { withCollectionSession } from "../../../../server/db/collection";
import { readBoundedJson, shareReply } from "../../../../server/share-http";
import {
  strategyFailure,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../server/strategy-requests/http";
import {
  runContributorCommand,
  strategyContributions,
} from "../../../../server/strategy-requests/contributor";
import { withStrategyRequest } from "../../../../server/strategy-requests/service";

/**
 * The signed-in author's own proposals.
 *
 * It is keyed by account and proposal, never by a link, so it keeps working
 * after a link is replaced. It carries no requester, no account and no
 * moderation state: a hidden proposal and a blocked identity are one status.
 */
export async function GET(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const before = new URL(request.url).searchParams.get("before");
    const page = before === null ? undefined : z.uuid().safeParse(before);
    if (page && !page.success)
      return shareReply({ error: "invalid-request" }, 400);
    const account = await verifiedAccount();
    if (!account) return shareReply({ error: "session-expired" }, 401);
    if (request.headers.get(accountHeader) !== account.id)
      return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withCollectionSession(
        async () => ({ user: account }),
        (tx, id) => strategyContributions(tx, id, page?.data),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}

/** Submit, edit or withdraw one proposal. The link token travels in the body. */
export async function POST(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const parsed = contributorRequestSchema.safeParse(
      await readBoundedJson(request, maxContributorRequestBytes),
    );
    if (!parsed.success) return shareReply({ error: "invalid-request" }, 400);
    const expected = request.headers.get(accountHeader);
    if (!expected) return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withStrategyRequest(request, expected, (tx, account) =>
        runContributorCommand(tx, account, parsed.data.command),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
