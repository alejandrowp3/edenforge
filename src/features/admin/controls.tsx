"use client";

import { useRouter } from "next/navigation";
import {
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import { useTheme } from "next-themes";
import { Button } from "../../components/ui/button";
import { SegmentedControl } from "../../components/ui/fields";

const subscribe = () => () => {};

export function ThemeChoice() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <SegmentedControl
      label="Theme"
      value={(mounted ? theme : "system") ?? "system"}
      onChange={setTheme}
      options={[
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
        { value: "system", label: "System" },
      ]}
    />
  );
}

/** Page heading with Refresh. A refresh is a new server render, so authority is checked again. */
export function RefreshFrame({
  asOf,
  loading = false,
  skeleton,
  children,
}: {
  asOf: string | null;
  loading?: boolean;
  skeleton: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [asked, setAsked] = useState(false);
  const busy = loading || pending;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-eyebrow font-semibold tracking-[0.14em] text-gold-ink uppercase">
            Since yesterday
          </p>
          <h1 className="mt-1 font-serif text-h1 font-normal">Overview</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {asOf && <p className="text-small text-text-2">As of {asOf}</p>}
          <Button
            loading={busy}
            onClick={() => {
              setAsked(true);
              start(() => router.refresh());
            }}
          >
            Refresh
          </Button>
          <p role="status" className="sr-only">
            {busy ? "Loading the overview" : asked ? "Overview refreshed" : ""}
          </p>
        </div>
      </div>
      {busy && skeleton}
      <div hidden={busy} className="flex flex-col gap-6 [&[hidden]]:hidden">
        {children}
      </div>
    </>
  );
}
