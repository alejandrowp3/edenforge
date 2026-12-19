import Link from "next/link";
import { cn } from "../../lib/cn";

export const policyPages = [
  { href: "/privacy", label: "Privacy" },
  { href: "/guidelines", label: "Guidelines" },
  { href: "/credits", label: "Credits" },
  { href: "/how-it-was-built", label: "How it's built" },
  { href: "/contact", label: "Contact" },
] as const;

/** Text links with the touch target the public pages are audited for: 44px below `lg`, 36px above. */
export const policyLink =
  "inline-flex min-h-11 items-center rounded-sm px-1.5 underline-offset-2 hover:text-text hover:underline lg:min-h-9";

/** Navigation between the policy pages themselves. The shell and shared pages use `PolicyFooter`. */
export function PolicyLinks({ className }: { className?: string }) {
  return (
    <nav
      aria-label="Policies"
      className={cn(
        "flex flex-wrap items-center gap-x-1 gap-y-0.5 font-sans text-[12.5px] text-text-3",
        className,
      )}
    >
      {policyPages.map((page) => (
        <Link key={page.href} href={page.href} className={policyLink}>
          {page.label}
        </Link>
      ))}
    </nav>
  );
}
