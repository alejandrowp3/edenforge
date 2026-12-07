import "server-only";
import { ZodError } from "zod";
import { AccountDeletedError } from "../db/account-lifecycle.ts";
import { shareReply } from "../share-http.ts";
import { TeamShareFailure } from "./service.ts";

/** Team sharing stays dark unless a deployment opts in, mirroring the Cloud Teams development flag. */
export const teamSharingEnabled = () =>
  process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT === "1";

export const sharingUnavailable = () =>
  shareReply({ error: "team-sharing-unavailable" }, 503);

/** Maps a failure to a status and a stable code. Messages, tokens and request bodies never leave the server. */
export function sharingFailure(error: unknown) {
  if (error instanceof TeamShareFailure)
    return shareReply({ error: error.code }, error.status);
  if (error instanceof AccountDeletedError)
    return shareReply({ error: "account-unavailable" }, 403);
  if (error instanceof ZodError)
    return shareReply({ error: "invalid-request" }, 400);
  // Anything else may have happened after the commit, so it must not read as a refusal.
  return shareReply({ error: "unexpected" }, 500);
}
