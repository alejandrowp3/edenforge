"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { Usage } from "./event";
import { recordOnce, recordUsage } from "./record";

// Every page loads this file, so it stays free of interface components.
export function UsageViews() {
  const pathname = usePathname();
  useEffect(() => {
    const count = () => recordUsage("$pageview");
    // A browser can load a page in advance that nobody ends up opening.
    if (!("prerendering" in document && document.prerendering)) return count();
    document.addEventListener("prerenderingchange", count, { once: true });
    return () => document.removeEventListener("prerenderingchange", count);
  }, [pathname]);
  return null;
}

/**
 * Counts a goal the player reaches here, not one that was already met when `subject` was opened.
 * A null subject means its data is not ready.
 */
export function useReached(
  event: Usage["event"],
  subject: string | null,
  reached: boolean,
) {
  const waiting = useRef<string | null>(null);
  useEffect(() => {
    if (!reached) waiting.current = subject;
    else if (subject !== null && waiting.current === subject) {
      waiting.current = null;
      recordOnce(event, subject);
    }
  }, [event, subject, reached]);
}
