import type { ReactNode } from "react";

/** Shown on every policy page. Change it whenever the wording of any of them changes. */
export const policyUpdated = "18 December 2026";

export function PolicyPage({
  title,
  lead,
  children,
}: {
  title: string;
  lead: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="flex flex-col gap-9">
      <header className="flex flex-col gap-3">
        <p className="font-sans text-eyebrow font-semibold uppercase text-text-3">
          EdenForge public beta
        </p>
        <h1 className="font-serif text-h1 text-text">{title}</h1>
        <p className="font-sans text-[16px] leading-[1.55] text-text-2">
          {lead}
        </p>
        <p className="font-sans text-small text-text-3">
          Last updated {policyUpdated}
        </p>
      </header>
      {children}
    </article>
  );
}

export function PolicySection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-border pt-7 font-sans text-body text-text-2 [&_a]:font-medium [&_a]:text-gold-ink [&_a]:underline [&_a]:underline-offset-2 [&_li]:pl-1 [&_strong]:font-semibold [&_strong]:text-text [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1.5 [&_ul]:pl-5"
    >
      <h2 id={id} className="scroll-mt-24 font-serif text-h2 text-text">
        {title}
      </h2>
      {children}
    </section>
  );
}
