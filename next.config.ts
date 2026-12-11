import type { NextConfig } from "next";
import {
  documentCspSource,
  requestCspHeader,
} from "./src/features/strategy-requests/csp.ts";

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
        ],
      })),
      // One policy for every document (D-S2-1 as amended in P10-A): players render on /r and inside /requests, and a
      // client transition keeps the policy of the document it started in.
      ...(csp ? [{ source: documentCspSource, headers: [csp] }] : []),
    ];
  },
};

export default config;
