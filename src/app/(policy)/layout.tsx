import Link from "next/link";
import { Symbol } from "../../components/brand/brand";
import { PolicyLinks } from "../../features/policy/links";

/**
 * Static reading pages. They sit outside the player shell on purpose: no account, catalog or stored collection
 * is loaded, so they open the same way for a guest, a signed-in player and someone who only followed a link.
 */
export default function PolicyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="ef-canvas flex min-h-dvh flex-col text-text">
      <a
        href="#content"
        className="fixed left-2 top-2 z-[80] -translate-y-[150%] rounded-md bg-raised px-4 py-3 font-serif font-semibold text-text shadow-ef-2 focus:translate-y-0"
      >
        Skip to content
      </a>
      <header className="border-b border-border bg-sunken pt-[var(--ef-safe-top)]">
        <div className="mx-auto flex min-h-14 w-full max-w-[760px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5 md:px-6">
          {/* Avoid loading the player shell while someone reads a policy. */}
          <Link
            href="/"
            prefetch={false}
            className="mr-auto flex items-center gap-2.5 rounded-md py-1.5 pr-2"
          >
            <Symbol size={26} gold />
            <span className="font-serif text-[20px] leading-none tracking-[0.01em]">
              EdenForge
            </span>
          </Link>
          <PolicyLinks className="text-[13.5px] text-text-2" />
        </div>
      </header>
      <main
        id="content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[760px] flex-1 px-4 pb-16 pt-9 outline-none md:px-6 md:pt-12"
      >
        {children}
      </main>
      <footer className="border-t border-border bg-sunken pb-[var(--ef-safe-bottom)]">
        <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-4 font-sans text-small text-text-3 md:px-6">
          <span>
            EdenForge is an independent fan project and is not affiliated with
            the makers of Another Eden.
          </span>
          <Link
            href="/"
            prefetch={false}
            className="font-medium text-gold-ink underline underline-offset-2"
          >
            Back to EdenForge
          </Link>
        </div>
      </footer>
    </div>
  );
}
