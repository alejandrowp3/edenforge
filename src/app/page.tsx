import { AppShell } from "../components/app-shell";
import demo from "../../public/data/characters.v1.json";
import { demoPath } from "../features/catalog/schema.ts";
import { readLocalCatalog } from "../features/catalog/local";

export default async function Home() {
  const local =
    process.env.NODE_ENV === "development" ? await readLocalCatalog() : null;
  const reference = local
    ? { url: "/local-catalog", version: local.version }
    : { url: demoPath, version: demo.version };
  return <AppShell reference={reference} />;
}
