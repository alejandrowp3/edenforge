import { accountHeader } from "../../../features/collection/cloud-model";
import {
  maxStrategyRequestBytes,
  strategyRequestSchema,
} from "../../../features/strategy-requests/api";
import { authConfig, verifiedAccount } from "../../../server/auth";
import { withCollectionSession } from "../../../server/db/collection";
import { readBoundedJson, shareReply } from "../../../server/share-http";
import {
  strategyFailure,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../server/strategy-requests/http";
import {
  previewStrategySnapshot,
  runStrategyCommand,
  strategyOverview,
  strategyRequestLink,
  withStrategyRequest,
} from "../../../server/strategy-requests/service";

/** The owner's requests, their unread counts, and the generation commands bind to. */
export async function GET(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const account = await verifiedAccount();
    if (!account) return shareReply({ error: "session-expired" }, 401);
    if (request.headers.get(accountHeader) !== account.id)
      return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withCollectionSession(
        async () => ({ user: account }),
        strategyOverview,
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}

/**
 * `preview` computes and authenticates a snapshot, `command` confirms one or
 * changes a request, and `link` hands the owner their own current link. The
 * token never appears in a path or query string on any of these.
 */
export async function POST(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  try {
    const parsed = strategyRequestSchema.safeParse(
      await readBoundedJson(request, maxStrategyRequestBytes),
    );
    if (!parsed.success) return shareReply({ error: "invalid-request" }, 400);
    const expected = request.headers.get(accountHeader);
    if (!expected) return shareReply({ error: "account-changed" }, 403);
    const body = parsed.data;
    const origin = authConfig?.origin ?? "";
    return shareReply(
      await withStrategyRequest(request, expected, async (tx, account) => {
        if (body.action === "preview")
          return previewStrategySnapshot(tx, account, body.preview);
        if (body.action === "link")
          return strategyRequestLink(tx, account, body.requestId, origin);
        return runStrategyCommand(tx, account, body.command, origin);
      }),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
