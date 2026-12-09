import type { NextConfig } from "next";
import { requestCspHeader } from "./src/features/strategy-requests/csp.ts";

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingExcludes: { "/*": ["./research/**/*"] },
  async headers() {
    const csp = requestCspHeader(process.env);
    return [
      ...["/s", "/t", "/r"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          // Route-scoped (D-S2-1): the public request page is the only route that renders players.
          ...(source === "/r" && csp ? [csp] : []),
        ],
      })),
    ];
  },
};

export default config;
