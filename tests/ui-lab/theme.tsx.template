"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { Button } from "../../../components/ui/button";

const subscribe = () => () => {};

export function ThemeToggleForLab() {
  const { resolvedTheme, setTheme } = useTheme();
  // next-themes reads storage on the client only, so the label waits for hydration.
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <Button
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      Theme: {mounted ? resolvedTheme : "…"}
    </Button>
  );
}
