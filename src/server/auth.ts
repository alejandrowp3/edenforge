import "server-only";
import { createNeonAuth } from "@neon/auth/next/server";
import { z } from "zod";

const env = z.object({
  NEON_AUTH_BASE_URL: z.url({ protocol: /^https$/, hostname: /\.neon\.tech$/ }),
  NEON_AUTH_COOKIE_SECRET: z.string().min(32),
  NEON_AUTH_APP_ORIGIN: z.url({ protocol: /^https?$/ }),
});

function configureAuth() {
  const config = env.safeParse(process.env);
  if (!config.success) return null;
  const origin = new URL(config.data.NEON_AUTH_APP_ORIGIN);
  if (
    origin.origin !== config.data.NEON_AUTH_APP_ORIGIN ||
    (origin.protocol !== "https:" &&
      !["localhost", "127.0.0.1"].includes(origin.hostname))
  )
    return null;

  const auth = createNeonAuth({
    baseUrl: config.data.NEON_AUTH_BASE_URL,
    cookies: {
      secret: config.data.NEON_AUTH_COOKIE_SECRET,
      sameSite: "lax",
      sessionDataTtl: 60,
    },
    logLevel: "silent",
  });
  return {
    auth,
    origin: origin.origin,
    discord: process.env.NEON_AUTH_DISCORD_ENABLED === "true",
  };
}

export const authConfig = configureAuth();

export const accountHeaders = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
};

/** Protected operations use a fresh check against Neon, even with a signed cache cookie. */
export async function verifiedAccount() {
  if (!authConfig) return null;
  return accountFrom(
    await authConfig.auth.getSession({
      query: { disableCookieCache: "true" },
    }),
  );
}

/** What a provider session answer establishes: an unexpired account, nobody, or an outage. */
export function accountFrom({
  data,
  error,
}: {
  data: {
    user: { id: string; name: string; email: string };
    session: { expiresAt?: unknown };
  } | null;
  error: { status?: number } | null;
}) {
  if (error && error.status !== 401)
    throw new Error("Account service unavailable.");
  if (
    !data?.user.id ||
    !data.session.expiresAt ||
    !(Date.parse(String(data.session.expiresAt)) > Date.now())
  )
    return null;
  return {
    id: data.user.id,
    name: data.user.name,
    email: data.user.email,
    expiresAt: String(data.session.expiresAt),
  };
}
