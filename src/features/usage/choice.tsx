"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import { setUsageOff, subscribeUsageChoice, usageIsOff } from "./record";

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
