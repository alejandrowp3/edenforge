import type { NextConfig } from "next";
import {
  documentCspSource,
  requestCspHeader,
} from "./src/features/strategy-requests/csp.ts";

const config: NextConfig = {
  devIndicators: false,
  // Tells the browser whether visits are counted. The key itself stays on the server.
  env: { EDENFORGE_USAGE: process.env.EDENFORGE_POSTHOG_KEY ? "1" : "" },
  // Database tests on a throwaway PostgreSQL only: the server must load the stand-in driver (tests/local), so the
  // driver cannot be bundled.
  ...(process.env.EDENFORGE_TEST_TARGET === "disposable-postgres"
    ? { serverExternalPackages: ["@neondatabase/serverless"] }
    : {}),
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingExcludes: { "/*": ["./research/**/*"] },
  async headers() {
    const csp = requestCspHeader(process.env);
    return [
      // Published artwork is versioned by its ?v= revision, so a browser can keep it.
      {
        source: "/art/:path*",
        has: [{ type: "query" as const, key: "v" }],
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      // The administration view is private. Next itself marks its responses private and no-store.
      {
        source: "/admin",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      ...["/s", "/t", "/r"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      })),
      // One policy for every document (D-S2-1 as amended in P10-A): players render on /r and inside /requests, and a
      // client transition keeps the policy of the document it started in.
      ...(csp ? [{ source: documentCspSource, headers: [csp] }] : []),
    ];
  },
};

export default config;
