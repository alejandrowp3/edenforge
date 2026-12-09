import { AppShell } from "../../components/app-shell";
import demo from "../../../public/data/characters.v1.json";
import { demoPath } from "../../features/catalog/schema.ts";
import { readLocalCatalog } from "../../features/catalog/local";
import { AccountProvider } from "../../features/account/account";
import { authConfig } from "../../server/auth";

export default async function CodexLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const local =
    process.env.NODE_ENV === "development" ? await readLocalCatalog() : null;
  const reference = local
    ? { url: "/local-catalog", version: local.version }
    : { url: demoPath, version: demo.version };
  const shell = (
    <AppShell
      reference={reference}
      requests={process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT === "1"}
    >
      {children}
    </AppShell>
  );
  return authConfig ? (
    <AccountProvider discord={authConfig.discord}>{shell}</AccountProvider>
  ) : (
    shell
  );
}
