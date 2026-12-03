import { Compass } from "lucide-react";
import { CollectionEntry } from "../features/collection/entry";
import { ThemeSelect } from "../components/theme-select";
import { JumpLink } from "../components/jump-link";
import demo from "../../public/data/characters.v1.json";
import { demoPath } from "../features/catalog/schema.ts";
import { readLocalCatalog } from "../features/catalog/local";

export default async function Home() {
  const local =
    process.env.NODE_ENV === "development" ? await readLocalCatalog() : null;
  const reference = local
    ? { url: "/local-catalog", version: local.version }
    : { url: demoPath, version: demo.version };

  return (
    <>
      <JumpLink target="roster" className="skip-link">
        Skip to collection
      </JumpLink>
      <header className="site-header">
        <div className="frame header-inner">
          <a className="brand" href="#roster" aria-label="EdenForge home">
            <span className="brand-mark">
              <Compass aria-hidden="true" size={23} strokeWidth={1.5} />
            </span>
            <span>
              Eden<span className="brand-part">Forge</span>
            </span>
          </a>
          <nav aria-label="Main">
            <JumpLink target="roster" className="nav-link" current>
              Collection
            </JumpLink>
          </nav>
          <ThemeSelect />
        </div>
      </header>
      <main id="roster" tabIndex={-1} className="frame main-frame">
        <CollectionEntry reference={reference} />
      </main>
      <footer className="frame footer">
        <span>EdenForge · Unofficial, independent fan project</span>
        <JumpLink target="credits">Credits &amp; sources</JumpLink>
      </footer>
    </>
  );
}
