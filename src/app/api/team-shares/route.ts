import { accountHeader } from "../../../features/collection/cloud-model";
import {
  maxTeamShareRequestBytes,
  teamShareRequestSchema,
} from "../../../features/team-sharing/api";
import { verifiedAccount } from "../../../server/auth";
import { withCollectionSession } from "../../../server/db/collection";
import { readBoundedJson, shareReply } from "../../../server/share-http";
import {
  sharingFailure,
  sharingUnavailable,
  teamSharingEnabled,
} from "../../../server/team-sharing/http";
import {
  mutateTeamShare,
  previewCloudTeam,
  teamShareOverview,
  withTeamShareRequest,
} from "../../../server/team-sharing/service";

/** The owner's links and the generation that commands must bind to. */
export async function GET(request: Request) {
  if (!teamSharingEnabled()) return sharingUnavailable();
  try {
    const account = await verifiedAccount();
    if (!account) return shareReply({ error: "session-expired" }, 401);
    if (request.headers.get(accountHeader) !== account.id)
      return shareReply({ error: "account-changed" }, 403);
    return shareReply(
      await withCollectionSession(
        async () => ({ user: account }),
        teamShareOverview,
      ),
    );
  } catch (error) {
    return sharingFailure(error);
  }
}

/** `preview` reads a confirmed Cloud revision; `command` creates (Cloud or Guest) or revokes. */
export async function POST(request: Request) {
  if (!teamSharingEnabled()) return sharingUnavailable();
  try {
    const parsed = teamShareRequestSchema.safeParse(
      await readBoundedJson(request, maxTeamShareRequestBytes),
    );
    if (!parsed.success) return shareReply({ error: "invalid-request" }, 400);
    const expected = request.headers.get(accountHeader);
    if (!expected) return shareReply({ error: "account-changed" }, 403);
    const input = parsed.data;
    return shareReply(
      await withTeamShareRequest(request, expected, async (tx, account) => {
        if (input.action === "preview")
          return previewCloudTeam(tx, account, input);
        return mutateTeamShare(tx, account, input.command);
      }),
    );
  } catch (error) {
    return sharingFailure(error);
  }
}
