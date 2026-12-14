import "server-only";
import {
  createAuthServer,
  extractNeonAuthCookies,
  resolveNeonAuthLogging,
} from "@neon/auth/server";
import { headers } from "next/headers";
import { accountFrom, authConfig } from "../auth";

/**
 * verifiedAccount() for a server-rendered page. A page may not write cookies, and the Next adapter would try to when
 * the provider answers with Set-Cookie (a refreshed session), failing the check. This asks the provider the same
 * question through the SDK's own server toolkit and drops whatever cookies come back.
 */
export async function verifiedAccountForPage() {
  if (!authConfig) return null;
  const incoming = await headers();
  const auth = createAuthServer({
    baseUrl: process.env.NEON_AUTH_BASE_URL!,
    cookieSecret: process.env.NEON_AUTH_COOKIE_SECRET!,
    log: resolveNeonAuthLogging({ logLevel: "silent" }),
    context: () => ({
      getCookies: () => extractNeonAuthCookies(incoming),
      setCookie() {},
      getHeader: (name) => incoming.get(name),
      getOrigin: () => authConfig!.origin,
      getFramework: () => "nextjs",
    }),
  });
  return accountFrom(
    await auth.getSession({ query: { disableCookieCache: "true" } }),
  );
}
