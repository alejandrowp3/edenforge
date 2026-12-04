"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { SegmentedControl } from "./ui/fields";

const subscribe = () => () => {};

/** System / Light / Dark. The choice is stored by next-themes and applied as the `dark` class on <html>. */
export function ThemeSwitcher({ iconOnly = false }: { iconOnly?: boolean }) {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const value = (mounted ? theme : "system") ?? "system";
  const icon = (Icon: typeof Sun) => <Icon size={16} aria-hidden="true" />;
  return (
    <SegmentedControl
      label="Theme"
      value={value}
      onChange={setTheme}
      options={[
        { value: "system", label: "System", icon: icon(Monitor) },
        { value: "light", label: "Light", icon: icon(Sun) },
        { value: "dark", label: "Dark", icon: icon(Moon) },
      ].map((option) => ({ ...option, iconOnlyBelowLg: iconOnly }))}
    />
  );
}
