import Link from "next/link";
import { cn } from "../../lib/cn";

export const policyPages = [
  { href: "/privacy", label: "Privacy" },
  { href: "/guidelines", label: "Guidelines" },
  { href: "/contact", label: "Contact" },
] as const;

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
        <Link
          key={page.href}
          href={page.href}
          className="rounded-sm px-1.5 py-1.5 underline-offset-2 hover:text-text hover:underline"
        >
          {page.label}
        </Link>
      ))}
    </nav>
  );
}
