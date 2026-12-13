"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/button";
import {
  linkTokenOf,
  readReference,
  reportKind,
  reportReference,
} from "./contact";
import { policyPages } from "./links";

const subscribeHash = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
};
const useHash = () =>
  useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => "",
  );

/**
 * The policy row for the app shell and the shared pages. On a shared page the last link carries a report
 * reference for that link in its fragment, so a reader can report it without copying the address anywhere.
 * Plain anchors: /r serves its own document headers, and a full navigation keeps them.
 */
export function PolicyFooter({ className }: { className?: string }) {
  const kind = reportKind(usePathname());
  const token = linkTokenOf(useHash());
  const [reference, setReference] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    if (kind && token)
      void reportReference(kind, token).then(
        (value) => current && setReference(value),
        () => {},
      );
    return () => {
      current = false;
      setReference(null);
    };
  }, [kind, token]);
  return (
    <nav
      aria-label="Policies"
      className={cn(
        "flex flex-wrap items-center gap-x-1 gap-y-0.5 font-sans text-[12.5px] text-text-3",
        className,
      )}
    >
      {policyPages.map((page) => {
        const contact = page.href === "/contact";
        return (
          <a
            key={page.href}
            href={
              contact && reference ? `/contact#ref=${reference}` : page.href
            }
            className="rounded-sm px-1.5 py-1.5 underline-offset-2 hover:text-text hover:underline"
          >
            {contact && kind ? "Report or contact" : page.label}
          </a>
        );
      })}
    </nav>
  );
}

/** Shows the reference a shared page passed along, ready to copy into a report. */
export function ReportReference() {
  const reference = readReference(useHash());
  const [copied, setCopied] = useState(false);
  if (!reference)
    return (
      <p>
        To report a shared collection, team or request, open it and choose{" "}
        <strong>Report or contact</strong> at the bottom of that page. You will
        come back here with a reference for it, so you never need to copy the
        link itself.
      </p>
    );
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4">
      <p className="text-small text-text-3">
        Reference for the page you came from. It identifies the link to the
        owner and cannot be used to open it.
      </p>
      <code className="block select-all rounded-sm bg-secondary px-3 py-2 font-mono text-[13px] text-text [overflow-wrap:anywhere]">
        {reference}
      </code>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={() =>
            void navigator.clipboard.writeText(reference).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          Copy reference
        </Button>
        <span role="status" className="text-small text-text-2">
          {copied ? "Copied." : ""}
        </span>
      </div>
    </div>
  );
}
