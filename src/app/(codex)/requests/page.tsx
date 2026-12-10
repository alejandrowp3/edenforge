import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { RequestsWorkspace } from "../../../features/strategy-requests/workspace";

// The gate reads the flag at request time, so a build made with the feature on
// can still refuse the route when the deployment runs with it off.
export const dynamic = "force-dynamic";
/**
 * Read per request, so a disabled deployment also tells crawlers to leave the
 * address alone: the shared `(codex)` layout is async and streams the shell
 * before the page's gate runs, which fixes the status at 200 (documented Next
 * behaviour), so `noindex` is what keeps the dark route out of search.
 */
export function generateMetadata(): Metadata {
  const enabled = process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT === "1";
  return {
    title: "Requests · EdenForge",
    ...(enabled ? {} : { robots: { index: false, follow: false } }),
  };
}

function Pending() {
  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-5 md:px-6 lg:px-8">
      <h1 className="font-serif text-[26px] font-semibold">Requests</h1>
      <p role="status" className="mt-2 text-text-2">
        Opening Requests…
      </p>
    </div>
  );
}

/**
 * The same gate the API uses: with the flag off the workspace is never sent —
 * the address resolves to the application's not-found page and the client never
 * receives the feature's code. A 404 *status* would have to come from Proxy,
 * which is the Managed Auth middleware this increment does not touch.
 */
export default function RequestsPage() {
  if (process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT !== "1") notFound();
  return (
    <Suspense fallback={<Pending />}>
      <RequestsWorkspace
        cloudTeams={process.env.EDENFORGE_CLOUD_TEAMS_DEVELOPMENT === "1"}
      />
    </Suspense>
  );
}
