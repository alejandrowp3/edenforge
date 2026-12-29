import "server-only";
import { networkOf } from "./network.ts";

/**
 * Instance-local protection that supplements unguessable tokens and indexed
 * lookups. It is per warm instance, not an aggregate budget; the total also
 * bounds the map if client identifiers vary.
 */
export function perMinute(perClient: number, total: number) {
  let started = 0;
  let count = 0;
  const clients = new Map<string, number>();
  return (request: Request) => {
    const now = Date.now();
    if (now - started >= 60_000) {
      started = now;
      count = 0;
      clients.clear();
    }
    const address =
      process.env.VERCEL === "1"
        ? request.headers
            .get("x-vercel-forwarded-for")
            ?.split(",")[0]
            ?.trim()
            .slice(0, 64)
        : undefined;
    const client = address ? networkOf(address) : "local";
    const own = clients.get(client) ?? 0;
    if (count >= total || own >= (client === "local" ? 4 : 1) * perClient)
      return false;
    count++;
    clients.set(client, own + 1);
    return true;
  };
}
