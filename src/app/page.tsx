import { BookOpen } from "lucide-react";
import { CollectionEntry } from "../features/collection/entry";
import { ThemeSwitcher } from "../components/theme-switcher";
import { JumpLink } from "../components/jump-link";
import { Lockup, Symbol } from "../components/brand/brand";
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
      <JumpLink
        target="roster"
        className="fixed left-2 top-2 z-50 -translate-y-[150%] rounded-md bg-raised px-4 py-3 font-sans font-semibold text-text shadow-ef-2 focus:translate-y-0"
      >
        Skip to collection
      </JumpLink>
      <div className="min-h-dvh lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
        <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-border bg-sunken p-5 lg:flex">
          <a href="#roster" aria-label="EdenForge home" className="block pt-1">
            <Lockup height={40} />
          </a>
          <nav aria-label="Main">
            <JumpLink
              target="roster"
              current
              className="relative flex min-h-11 items-center gap-3 rounded-md bg-selected px-3 font-sans text-button font-semibold text-text before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:bg-border-deco"
            >
              <BookOpen size={18} aria-hidden="true" /> My Collection
            </JumpLink>
          </nav>
          <div className="mt-auto grid gap-3 font-sans text-small text-text-2">
            <ThemeSwitcher />
            <JumpLink target="credits" className="underline underline-offset-2">
              Credits &amp; sources
            </JumpLink>
            <p className="text-caption text-text-3">
              Unofficial, independent fan project.
            </p>
          </div>
        </aside>
        <div className="min-w-0">
          <header className="sticky top-0 z-30 flex h-[calc(3.5rem+var(--ef-safe-top))] items-center justify-between gap-3 border-b border-border bg-sunken px-4 pt-safe md:px-6 lg:hidden">
            <a
              href="#roster"
              aria-label="EdenForge home"
              className="flex items-center gap-2.5"
            >
              <Symbol size={30} />
              <span className="font-serif text-h2 font-semibold text-text">
                EdenForge
              </span>
            </a>
            <ThemeSwitcher iconOnly />
          </header>
          <main
            id="roster"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1240px] px-4 pb-10 pt-4 outline-none md:px-6 lg:px-8 lg:pt-8"
          >
            <CollectionEntry reference={reference} />
          </main>
          <footer className="mx-auto flex w-full max-w-[1240px] flex-wrap justify-between gap-x-4 border-t border-border px-4 pb-safe font-sans text-small text-text-3 md:px-6 lg:hidden">
            <span className="inline-flex min-h-11 items-center">
              EdenForge · Unofficial, independent fan project
            </span>
            <JumpLink
              target="credits"
              className="inline-flex min-h-11 items-center underline"
            >
              Credits &amp; sources
            </JumpLink>
          </footer>
        </div>
      </div>
    </>
  );
}
