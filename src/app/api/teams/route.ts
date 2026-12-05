import { accountHeader } from "../../../features/collection/cloud-model";
import {
  maxTeamRequestBytes,
  teamCommandSchema,
} from "../../../features/team-builder/cloud-contract";
import {
  accountHeaders,
  authConfig,
  verifiedAccount,
} from "../../../server/auth";
import { AccountDeletedError } from "../../../server/db/account-lifecycle";
import { withCollectionSession } from "../../../server/db/collection";
import { mutateTeams, readTeams, TeamFailure } from "../../../server/db/teams";

const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: accountHeaders });
async function handle(request: Request, write: boolean) {
  try {
    if (process.env.EDENFORGE_CLOUD_TEAMS_DEVELOPMENT !== "1")
      return reply({ error: "teams-unavailable" }, 503);
    if (
      write &&
      (!authConfig ||
        request.headers.get("origin") !== authConfig.origin ||
        new URL(request.url).origin !== authConfig.origin)
    )
      return reply({ error: "forbidden" }, 403);
    const account = await verifiedAccount();
    if (!account) return reply({ error: "session-expired" }, 401);
    if (request.headers.get(accountHeader) !== account.id)
      return reply({ error: "account-changed" }, 403);
    if (!write)
      return reply(
        await withCollectionSession(async () => ({ user: account }), readTeams),
      );
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return reply({ error: "expected-json" }, 415);
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "missing-command" }, 400);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0,
      text = "";
    let input: unknown;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxTeamRequestBytes) {
          await reader.cancel();
          return reply({ error: "request-size" }, 413);
        }
        text += decoder.decode(value, { stream: true });
      }
      input = JSON.parse(text + decoder.decode());
    } catch {
      return reply({ error: "invalid-command" }, 400);
    }
    const command = teamCommandSchema.safeParse(input);
    if (!command.success) return reply({ error: "invalid-command" }, 400);
    return reply(
      await withCollectionSession(
        async () => ({ user: account }),
        (tx, id) => mutateTeams(tx, id, command.data),
      ),
    );
  } catch (error) {
    if (error instanceof TeamFailure)
      return reply({ error: error.code, ...error.detail }, error.status);
    if (error instanceof AccountDeletedError)
      return reply({ error: "account-unavailable" }, 403);
    return reply({ error: "teams-unavailable" }, 503);
  }
}
export const GET = (request: Request) => handle(request, false);
export const POST = (request: Request) => handle(request, true);
