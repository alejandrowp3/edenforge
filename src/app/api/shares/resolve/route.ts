import {
  shareToken,
  unavailableShare,
} from "../../../../features/collection/hosted-share";
import { resolveShare } from "../../../../server/db/shares";
import { readShareRequest, shareReply } from "../../../../server/share-http";
import { z } from "zod";

const tokenInput = z.strictObject({ token: z.string().regex(shareToken) });
// Instance-local protection supplements the unguessable token and indexed lookup.
// The global cap also bounds this map even if client identifiers vary.
let windowStarted = 0;
let total = 0;
const clients = new Map<string, number>();
function allowLookup(request: Request) {
  const now = Date.now();
  if (now - windowStarted >= 60_000) {
    windowStarted = now;
    total = 0;
    clients.clear();
  }
  const client =
    (process.env.VERCEL === "1" &&
      request.headers
        .get("x-vercel-forwarded-for")
        ?.split(",")[0]
        ?.trim()
        .slice(0, 64)) ||
    "local";
  const count = clients.get(client) ?? 0;
  if (total >= 240 || count >= (client === "local" ? 120 : 30)) return false;
  total++;
  clients.set(client, count + 1);
  return true;
}

export async function POST(request: Request) {
  if (!allowLookup(request)) {
    const response = shareReply(
      { error: "Too many requests. Try again in a minute." },
      429,
    );
    response.headers.set("Retry-After", "60");
    return response;
  }
  const unavailable = () => shareReply({ error: unavailableShare }, 404);
  const parsed = tokenInput.safeParse(await readShareRequest(request));
  if (!parsed.success) return unavailable();
  try {
    const result = await resolveShare(parsed.data.token);
    return result.success ? shareReply(result.data) : unavailable();
  } catch {
    console.warn("edenforge.shares.resolve_unavailable");
    return shareReply(
      { error: "Shared collections are temporarily unavailable. Try again." },
      503,
    );
  }
}
