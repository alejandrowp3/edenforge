"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { Usage } from "./event";
import { recordOnce, recordUsage } from "./record";

const inputs = ["pointerdown", "click", "wheel", "keydown"] as const;

// Every page loads this file, so it stays free of interface components.
export function UsageViews() {
  const pathname = usePathname();
  const loading = useRef(true);
  useEffect(() => {
    const count = () => recordUsage("$pageview");
    // A browser can load a page in advance that nobody ends up opening.
    if (!("prerendering" in document && document.prerendering)) return count();
    document.addEventListener("prerenderingchange", count, { once: true });
    return () => document.removeEventListener("prerenderingchange", count);
  }, [pathname]);
  // A robot or an app loading a link in advance also counts as a visit. Someone who touches the page is a person.
  useEffect(() => {
    const listening = new AbortController();
    const used = () => {
      listening.abort();
      recordUsage("page used");
    };
    // A tap made while the page was still loading. Later pages would inherit it from the one before.
    if (loading.current && navigator.userActivation?.hasBeenActive) used();
    loading.current = false;
    const heard = (input: Event) => {
      // An untrusted event comes from a script.
      if (!input.isTrusted) return;
      if (input instanceof KeyboardEvent) {
        // Shortcuts are for the browser, such as changing tabs. A key held down may come from the page before.
        const { ctrlKey, metaKey, altKey, repeat } = input;
        if (ctrlKey || metaKey || altKey || repeat) return;
      }
      used();
    };
    for (const input of inputs)
      window.addEventListener(input, heard, {
        capture: true,
        passive: true,
        signal: listening.signal,
      });
    return () => listening.abort();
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
