import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingExcludes: { "/*": ["./research/**/*"] },
  async headers() {
    return [
      // S2 experiment only: route-scoped CSP and the same no-referrer header as the share pages.
      ...[
        { csp: "enforce", header: "Content-Security-Policy" },
        { csp: "report", header: "Content-Security-Policy-Report-Only" },
      ].map(({ csp, header }) => ({
        source: "/s2-lab",
        has: [{ type: "query" as const, key: "csp", value: csp }],
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: header, value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" },
        ],
      })),
      ...["/s", "/t"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      })),
    ];
  },
};

export default config;
