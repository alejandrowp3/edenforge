import type { Metadata } from "next";
import demo from "../../../public/data/characters.v1.json";
import { demoPath } from "../../features/catalog/schema";
import { readLocalCatalog } from "../../features/catalog/local";
import { AccountProvider } from "../../features/account/account";
import { ContributablePublicRequestPage } from "../../features/strategy-requests/builder/public-entry";
import { authConfig } from "../../server/auth";

// What a pasted link shows. It names no one and nothing about the request, because the server never knows which it is.
const cardTitle = "A player is asking for help with their Another Eden team";
const description =
  "See the team they use now and the characters they own, then propose a team. Looking is free and needs no account.";

export const metadata: Metadata = {
  title: "Request · EdenForge",
  description,
  openGraph: {
    type: "website",
    siteName: "EdenForge",
    title: cardTitle,
    description,
    locale: "en_US",
  },
  twitter: { card: "summary_large_image", title: cardTitle, description },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// The capability lives in the URL fragment, so the server renders only the shell and never sees it. The shell is the
// same for every link, and the feature and capability gates are answered by the resolver, not by this page.
export default async function PublicRequest() {
  const local =
    process.env.NODE_ENV === "development" ? await readLocalCatalog() : null;
  const reference = local
    ? { url: "/local-catalog", version: local.version }
    : { url: demoPath, version: demo.version };
  const page = (
    <ContributablePublicRequestPage
      reference={reference}
      signInAvailable={Boolean(authConfig)}
    />
  );
  return authConfig ? (
    <AccountProvider discord={authConfig.discord}>{page}</AccountProvider>
  ) : (
    page
  );
}
