"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/button";
import {
  readReference,
  reportHref,
  reportReference,
  reportTarget,
  type ReferenceState,
} from "./contact";
import { policyLink, policyPages } from "./links";

// The shell changes the fragment with pushState and a synthetic popstate, so both events count.
const subscribeHash = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
};
const useHash = () =>
  useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => "",
  );

/**
 * The policy row for the app shell and the shared pages. On a hosted shared page the last link carries a report
 * reference for that exact link. The reference is stored with the link it was computed for and is only used
 * while that link is still the current one, so a slow or late digest can never label a different link.
 * Plain anchors: /r serves its own document headers, and a full navigation keeps them.
 */
export function PolicyFooter({ className }: { className?: string }) {
  const pathname = usePathname();
  const hash = useHash();
  const target = useMemo(() => reportTarget(pathname, hash), [pathname, hash]);
  const [state, setState] = useState<ReferenceState | null>(null);
  useEffect(() => {
    if (!target) return;
    let current = true;
    reportReference(target).then(
      (reference) =>
        current && setState({ key: target.key, status: "ready", reference }),
      () => current && setState({ key: target.key, status: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [target]);
  const settled = target && state?.key === target.key;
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
            href={contact ? reportHref(target, state) : page.href}
            data-report={
              contact && target
                ? settled
                  ? state.status
                  : "pending"
                : undefined
            }
            onClick={
              contact && target && !settled
                ? (event) => {
                    // Activated before the digest finished: finish it for this link, then go. The reader
                    // never lands on Contact without the reference they asked for.
                    if (event.metaKey || event.ctrlKey || event.shiftKey)
                      return;
                    event.preventDefault();
                    reportReference(target).then(
                      (reference) =>
                        window.location.assign(
                          reportHref(target, {
                            key: target.key,
                            status: "ready",
                            reference,
                          }),
                        ),
                      () =>
                        window.location.assign(
                          reportHref(target, {
                            key: target.key,
                            status: "failed",
                          }),
                        ),
                    );
                  }
                : undefined
            }
            className={policyLink}
          >
            {contact && target ? "Report or contact" : page.label}
          </a>
        );
      })}
    </nav>
  );
}

/** Shows the reference a shared page passed along, ready to copy into a report. */
export function ReportReference() {
  const read = readReference(useHash());
  // Remembers which reference was copied, so the confirmation never outlives the reference it was about.
  const [copy, setCopy] = useState<{ reference: string; ok: boolean } | null>(
    null,
  );
  if (!read)
    return (
      <p>
        To report a shared collection, team or request, open it and choose{" "}
        <strong>Report or contact</strong> at the bottom of that page. You will
        come back here with a reference for it, so you never need to copy the
        link itself.
      </p>
    );
  if (read.status === "unavailable")
    return (
      <p role="status">
        <strong>A reference could not be created in this browser.</strong> You
        can still report the page: say what kind of page it was and what was
        wrong with it, and the owner will ask for what is needed.
      </p>
    );
  const { reference } = read;
  const shown = copy?.reference === reference ? copy : null;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4">
      <p className="text-small text-text-3">
        Reference for the page you came from. It identifies the link to the
        owner and cannot be used to open it.
      </p>
      <code
        data-reference
        className="block select-all rounded-sm bg-secondary px-3 py-2 font-mono text-[13px] text-text [overflow-wrap:anywhere]"
      >
        {reference}
      </code>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={() =>
            void navigator.clipboard.writeText(reference).then(
              () => setCopy({ reference, ok: true }),
              () => setCopy({ reference, ok: false }),
            )
          }
        >
          Copy reference
        </Button>
        <span role="status" className="text-small text-text-2">
          {shown
            ? shown.ok
              ? "Copied."
              : "Could not copy. Select the reference and copy it by hand."
            : ""}
        </span>
      </div>
    </div>
  );
}
