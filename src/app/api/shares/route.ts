import { accountHeader } from "../../../features/collection/cloud-model";
import { shareAction } from "../../../features/collection/hosted-share";
import { authConfig, verifiedAccount } from "../../../server/auth";
import { withCollectionSession } from "../../../server/db/collection";
import { listShares, manageShare } from "../../../server/db/shares";
import { readShareRequest, shareReply } from "../../../server/share-http";
import { AccountDeletedError } from "../../../server/db/account-lifecycle";

async function authorize(request: Request) {
  const account = await verifiedAccount();
  if (!account) return shareReply({ error: "Session expired." }, 401);
  if (request.headers.get(accountHeader) !== account.id)
    return shareReply({ error: "Account changed." }, 403);
  return account;
}

export async function GET(request: Request) {
  try {
    const account = await authorize(request);
    if (account instanceof Response) return account;
    return shareReply(
      await withCollectionSession(async () => ({ user: account }), listShares),
    );
  } catch (error) {
    if (error instanceof AccountDeletedError)
      return shareReply({ error: "Account unavailable." }, 403);
    return shareReply(
      { error: "Shared links are temporarily unavailable." },
      503,
    );
  }
}

export async function POST(request: Request) {
  try {
    const origin = authConfig?.origin;
    if (
      !origin ||
      request.headers.get("origin") !== origin ||
      new URL(request.url).origin !== origin
    )
      return shareReply({ error: "Forbidden." }, 403);
    const account = await authorize(request);
    if (account instanceof Response) return account;
    const parsed = shareAction.safeParse(await readShareRequest(request));
    if (!parsed.success)
      return shareReply({ error: "Invalid share request." }, 400);
    const result = await withCollectionSession(
      async () => ({ user: account }),
      (tx, id) => manageShare(tx, id, parsed.data, origin),
    );
    return shareReply(result.body, result.status);
  } catch (error) {
    if (error instanceof AccountDeletedError)
      return shareReply({ error: "Account unavailable." }, 403);
    return shareReply(
      {
        error:
          "The share operation could not be confirmed. Check Manage shared links before retrying.",
      },
      503,
    );
  }
}
