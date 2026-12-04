import { z } from "zod";
import { accountHeader } from "../../../../features/collection/cloud-model";
import {
  accountHeaders,
  authConfig,
  verifiedAccount,
} from "../../../../server/auth";

const socialRequest = z.object({ provider: z.enum(["google", "discord"]) });

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const config = authConfig;
  const reply = (error: string, status: number) =>
    Response.json({ error }, { status, headers: accountHeaders });
  if (!config) return reply("Sign-in is unavailable.", 503);
  if (
    request.headers.get("origin") !== config.origin ||
    new URL(request.url).origin !== config.origin
  ) {
    return reply("Forbidden", 403);
  }

  const path = (await context.params).path.join("/");
  const handler = config.auth.handler();
  async function forward(upstream: Request) {
    const response = await handler.POST(upstream, context);
    response.headers.set("Cache-Control", accountHeaders["Cache-Control"]);
    return response;
  }
  if (path === "sign-out") {
    try {
      const account = await verifiedAccount();
      if (!account) return reply("Session expired.", 401);
      if (request.headers.get(accountHeader) !== account.id)
        return reply("Account changed.", 403);
      // The SDK revokes the session from this same request's cookie. Suppress
      // clearing cookies in the response, which might arrive after another sign-in.
      const headers = new Headers(request.headers);
      headers.set("Content-Type", "application/json");
      headers.delete("Content-Length");
      const response = await forward(
        new Request(request.url, { method: "POST", headers, body: "{}" }),
      );
      if (!response.ok) return reply("Sign-out could not be confirmed.", 503);
      return Response.json({ success: true }, { headers: accountHeaders });
    } catch {
      return reply("Sign-out could not be confirmed.", 503);
    }
  }
  if (path !== "sign-in/social") return reply("Not found", 404);

  const input = socialRequest.safeParse(await request.json().catch(() => null));
  if (
    !input.success ||
    (input.data.provider === "discord" && !config.discord)
  ) {
    return reply("Sign-in provider is unavailable.", 400);
  }

  // The app controls every return URL. Other upstream sign-in options are not forwarded.
  const body = JSON.stringify({
    provider: input.data.provider,
    callbackURL: `${config.origin}/auth/complete`,
    errorCallbackURL: `${config.origin}/?auth=error`,
    additionalParams:
      input.data.provider === "google"
        ? { prompt: "select_account" }
        : undefined,
  });
  const headers = new Headers(request.headers);
  headers.set("Content-Type", "application/json");
  headers.delete("Content-Length");
  return forward(new Request(request.url, { method: "POST", headers, body }));
}
