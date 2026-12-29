import { checkBotId } from "botid/server";
import {
  guestCommandRequestSchema,
  maxGuestRequestBytes,
} from "../../../../features/strategy-requests/guest-api";
import { readBoundedJson, shareReply } from "../../../../server/share-http";
import {
  runGuestCommand,
  withGuest,
} from "../../../../server/strategy-requests/guest";
import {
  strategyFailure,
  strategyLimited,
  strategyRequestsEnabled,
  strategyUnavailable,
} from "../../../../server/strategy-requests/http";
import { perMinute } from "../../../../server/strategy-requests/limiter";

const allow = perMinute(20, 400);
const allowSending = perMinute(10, 60);
const checkTimeoutMs = 5_000;

/**
 * Vercel's own invisible check. Only a verdict that says "not a bot" lets a team through: the package also answers when
 * its service fails, without a verdict, and a check that cannot be made is a refusal. Only `next dev` goes without it.
 */
async function human() {
  if (process.env.NODE_ENV !== "production") return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { isBot } = await Promise.race([
      checkBotId(),
      new Promise<never>((_, refuse) => {
        timer = setTimeout(
          () => refuse(new Error("bot check timed out")),
          checkTimeoutMs,
        );
      }),
    ]);
    if (typeof isBot === "boolean") return !isBot;
  } catch {
    /* Said below: no verdict arrived. */
  } finally {
    clearTimeout(timer);
  }
  console.warn("edenforge.strategy_requests.guest_check_unavailable");
  return false;
}

/**
 * Send, change or take back a team without an account. The secret that proves
 * whose it is travels in the body. Taking a team back is never held to the bot
 * check or to the limit on sending: it is the guest's own privacy action.
 */
export async function POST(request: Request) {
  if (!strategyRequestsEnabled()) return strategyUnavailable();
  if (!allow(request)) return strategyLimited();
  try {
    const parsed = guestCommandRequestSchema.safeParse(
      await readBoundedJson(request, maxGuestRequestBytes),
    );
    if (!parsed.success) return shareReply({ error: "invalid-request" }, 400);
    const { secret, command } = parsed.data;
    if (command.operation.kind !== "withdraw") {
      if (!allowSending(request)) return strategyLimited();
      if (!(await human()))
        return shareReply({ error: "guest-check-failed" }, 403);
    }
    return shareReply(
      await withGuest(request, secret, (tx, guest) =>
        runGuestCommand(tx, guest, command),
      ),
    );
  } catch (error) {
    return strategyFailure(error);
  }
}
