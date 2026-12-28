import { after, userAgent } from "next/server";
import { posthogEvent, usageSchema } from "../../../features/usage/posthog";
import { readBoundedJson } from "../../../server/share-http";

const none = () =>
  new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

// Slows down false visits, from one address or many. It is no monthly cap: each instance counts alone, in memory.
const robot = /headless|crawler|spider|bot\//i;
let windowStarted = 0;
let total = 0;
const clients = new Map<string, number>();
function allow(client: string) {
  const now = Date.now();
  if (now - windowStarted >= 60_000) {
    windowStarted = now;
    total = 0;
    clients.clear();
  }
  const count = clients.get(client) ?? 0;
  if (total >= 600 || count >= 60) return false;
  total++;
  clients.set(client, count + 1);
  return true;
}

/** Always answers the same, so counting can never disturb a page. */
export async function POST(request: Request) {
  const token = process.env.EDENFORGE_POSTHOG_KEY;
  const ip =
    process.env.VERCEL === "1"
      ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
      : "127.0.0.1";
  const host = request.headers.get("host");
  const agent = userAgent(request);
  if (
    !token ||
    !ip ||
    !host ||
    !agent.ua ||
    agent.isBot ||
    robot.test(agent.ua) ||
    request.headers.get("sec-fetch-site") !== "same-origin" ||
    !allow(ip)
  )
    return none();
  const usage = usageSchema.safeParse(await readBoundedJson(request, 512));
  if (!usage.success) return none();
  const event = posthogEvent(usage.data, {
    ip,
    browser: agent.ua.slice(0, 500),
    device:
      agent.device.type === "mobile"
        ? "Mobile"
        : agent.device.type === "tablet"
          ? "Tablet"
          : "Desktop",
    host,
  });
  after(async () => {
    try {
      const response = await fetch(
        new URL(
          "/i/v0/e/",
          process.env.EDENFORGE_POSTHOG_HOST || "https://us.i.posthog.com",
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_key: token, ...event }),
          signal: AbortSignal.timeout(5_000),
        },
      );
      if (!response.ok) console.warn("edenforge.usage.refused");
    } catch {
      console.warn("edenforge.usage.unavailable");
    }
  });
  return none();
}
