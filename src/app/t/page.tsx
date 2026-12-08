import type { Metadata } from "next";
import demo from "../../../public/data/characters.v1.json";
import { demoPath } from "../../features/catalog/schema";
import { readLocalCatalog } from "../../features/catalog/local";
import { AccountProvider } from "../../features/account/account";
import { PublicTeamPage } from "../../features/team-sharing/public-page";
import { authConfig } from "../../server/auth";

export const metadata: Metadata = {
  title: "Shared team · EdenForge",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// The token lives in the URL fragment, so the server renders only the shell and never sees it.
export default async function SharedTeamPage() {
  const local =
    process.env.NODE_ENV === "development" ? await readLocalCatalog() : null;
  const reference = local
    ? { url: "/local-catalog", version: local.version }
    : { url: demoPath, version: demo.version };
  const page = (
    <PublicTeamPage
      reference={reference}
      cloudTeams={process.env.EDENFORGE_CLOUD_TEAMS_DEVELOPMENT === "1"}
    />
  );
  // The account only decides which destinations the copy dialog offers; viewing never needs it.
  return authConfig ? (
    <AccountProvider discord={authConfig.discord}>{page}</AccountProvider>
  ) : (
    page
  );
}
