import "server-only";
import { ZodError } from "zod";
import { AccountDeletedError } from "../db/account-lifecycle.ts";
import { shareReply } from "../share-http.ts";
import { StrategyFailure } from "./service.ts";
import { strategyCode } from "./service.ts";

/** Strategy Requests stay dark unless a deployment opts in, as Team Sharing does. */
export const strategyRequestsEnabled = () =>
  process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT === "1";

/**
 * The same refusal a disabled, unmigrated, unactivated or fenced installation
 * gives, so none of them can be told apart from outside.
 */
export const strategyUnavailable = () =>
  shareReply({ error: "strategy-requests-unavailable" }, 503);

export function strategyLimited() {
  const response = shareReply({ error: "rate-limited" }, 429);
  response.headers.set("Retry-After", "60");
  return response;
}

/**
 * Maps a failure to a status and a stable code. Database messages, tokens,
 * snapshots and request bodies never leave the server.
 */
export function strategyFailure(error: unknown) {
  const mapped = strategyCode(error);
  if (mapped)
    return shareReply(
      {
        error: mapped[0],
        ...(error instanceof StrategyFailure ? (error.detail ?? {}) : {}),
      },
      mapped[1],
    );
  if (error instanceof AccountDeletedError)
    return shareReply({ error: "account-unavailable" }, 403);
  if (error instanceof ZodError)
    return shareReply({ error: "invalid-request" }, 400);
  // Anything else may have happened after the commit, so it must not read as a
  // refusal, and the cause stays in the server's own log.
  console.warn("edenforge.strategy_requests.unexpected");
  return shareReply({ error: "unexpected" }, 500);
}
