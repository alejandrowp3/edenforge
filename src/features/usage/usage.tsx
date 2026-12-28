"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import type { Usage } from "./event";
import {
  recordUsage,
  setUsageOff,
  subscribeUsageChoice,
  usageIsOff,
} from "./record";

export function UsageViews() {
  const pathname = usePathname();
  useEffect(() => recordUsage("$pageview"), [pathname]);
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
      recordUsage(event);
    }
  }, [event, subject, reached]);
}

export function UsageChoice() {
  const off = useSyncExternalStore(
    subscribeUsageChoice,
    usageIsOff,
    () => false,
  );
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Button onClick={() => setFailed(!setUsageOff(!off))}>
        {off ? "Count my visits" : "Don’t count my visits"}
      </Button>
      <p role="status">
        {failed
          ? "This browser could not save your choice."
          : off
            ? "Visits from this browser are not counted."
            : "Visits from this browser are counted."}
      </p>
    </div>
  );
}
