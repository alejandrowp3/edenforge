import { preload } from "react-dom";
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
  // Ask for the catalog with the document instead of after the scripts have run: every portrait waits for it.
  if (!local)
    preload(reference.url + "?v=" + encodeURIComponent(reference.version), {
      as: "fetch",
      crossOrigin: "anonymous",
    });
  // The outline of every field and choice: without it they show no edge until the file arrives.
  preload("/ui/field-frame.svg", { as: "image" });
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
