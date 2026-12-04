"use client";

import { useEffect } from "react";
import { useTheme } from "next-themes";
import { FlaskConical, X } from "lucide-react";
import { SegmentedControl } from "../components/ui/fields";
import { usePreferences } from "../features/collection/preferences";
import {
  spikeEnabled,
  useSpike,
  type LayoutOption,
  type TypeOption,
} from "./store";

const typeNames: Record<TypeOption, string> = {
  a: "Marcellus + Source Sans 3",
  b: "Crimson Pro + Inter",
  c: "Source Serif 4 + Source Sans 3",
};
const layoutNames: Record<LayoutOption, string> = {
  a: "Refined approved (single column)",
  b: "Two-column Codex",
  c: "Adaptive wide-screen Codex",
};

/** Applies the selected options to <html> and renders the temporary comparison panel. Development and spike builds only. */
export function SpikePanel() {
  const { type, layout, demo, open, set, reset } = useSpike();
  const { view, density, setView, setDensity } = usePreferences();
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    void Promise.resolve(useSpike.persist.rehydrate()).then(() => {
      // ?type=a&layout=c&demo=1&theme=dark&view=grid&density=compact preselects options (used for side-by-side captures).
      const query = new URLSearchParams(window.location.search);
      const pick = <T extends string>(key: string, allowed: readonly T[]) =>
        allowed.find((value) => value === query.get(key));
      const nextType = pick("type", ["a", "b", "c"] as const);
      const nextLayout = pick("layout", ["a", "b", "c"] as const);
      if (nextType) useSpike.setState({ type: nextType });
      if (nextLayout) useSpike.setState({ layout: nextLayout });
      if (query.has("demo"))
        useSpike.setState({ demo: query.get("demo") === "1" });
      const nextTheme = pick("theme", ["light", "dark", "system"] as const);
      if (nextTheme) setTheme(nextTheme);
      const nextView = pick("view", ["codex", "grid"] as const);
      if (nextView) usePreferences.setState({ view: nextView });
      const nextDensity = pick("density", [
        "auto",
        "compact",
        "comfortable",
      ] as const);
      if (nextDensity) usePreferences.setState({ density: nextDensity });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    document.documentElement.dataset.type = type;
    document.documentElement.dataset.layout = layout;
  }, [type, layout]);

  if (!spikeEnabled) return null;
  const row = (label: string, children: React.ReactNode, note?: string) => (
    <div className="flex flex-col gap-1.5">
      <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.1em] text-gold-ink">
        {label}
      </span>
      {children}
      {note && (
        <span className="font-sans text-[12px] text-text-3">{note}</span>
      )}
    </div>
  );
  return (
    <div className="fixed bottom-[76px] right-3 z-[90] lg:bottom-4">
      {open ? (
        <section
          aria-label="Typography and layout comparison"
          className="flex max-h-[80dvh] w-[19rem] flex-col gap-3.5 overflow-y-auto rounded-lg border border-border-deco bg-raised p-4 shadow-ef-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-sans text-[14px] font-semibold">
              Spike · typography and layout
            </h2>
            <button
              type="button"
              aria-label="Close comparison panel"
              onClick={() => set({ open: false })}
              className="grid size-9 place-items-center rounded-sm hover:bg-secondary"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {row(
            "Typography",
            <SegmentedControl
              label="Typography"
              value={type}
              onChange={(next) => set({ type: next })}
              height={36}
              options={[
                { value: "a", label: "A" },
                { value: "b", label: "B" },
                { value: "c", label: "C" },
              ]}
            />,
            typeNames[type],
          )}
          {row(
            "Desktop layout",
            <SegmentedControl
              label="Desktop layout"
              value={layout}
              onChange={(next) => set({ layout: next })}
              height={36}
              options={[
                { value: "a", label: "A" },
                { value: "b", label: "B" },
                { value: "c", label: "C" },
              ]}
            />,
            layoutNames[layout],
          )}
          {row(
            "Density",
            <SegmentedControl
              label="Density"
              value={density}
              onChange={setDensity}
              height={36}
              options={[
                { value: "auto", label: "Auto" },
                { value: "compact", label: "Compact" },
                { value: "comfortable", label: "Comfy" },
              ]}
            />,
          )}
          {row(
            "Theme",
            <SegmentedControl
              label="Theme"
              value={theme ?? "system"}
              onChange={setTheme}
              height={36}
              options={[
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
                { value: "system", label: "System" },
              ]}
            />,
          )}
          {row(
            "View",
            <SegmentedControl
              label="Collection view"
              value={view}
              onChange={setView}
              height={36}
              options={[
                { value: "codex", label: "Codex" },
                { value: "grid", label: "Grid" },
              ]}
            />,
          )}
          {row(
            "Data",
            <SegmentedControl
              label="Data"
              value={demo ? "demo" : "mine"}
              onChange={(next) => set({ demo: next === "demo" })}
              height={36}
              options={[
                { value: "mine", label: "My collection" },
                { value: "demo", label: "Demo" },
              ]}
            />,
            demo
              ? "Isolated in-memory demo. Your saved collection is untouched."
              : "Your real saved collection.",
          )}
          <button
            type="button"
            onClick={() => {
              reset();
              setDensity("auto");
              setView("codex");
              setTheme("system");
            }}
            className="h-10 rounded-md border border-border-control bg-surface font-sans text-[13.5px] font-semibold hover:bg-secondary"
          >
            Reset to baseline (C + A)
          </button>
        </section>
      ) : (
        <button
          type="button"
          onClick={() => set({ open: true })}
          className="flex h-11 items-center gap-2 rounded-full border border-border-deco bg-raised px-4 font-sans text-[13.5px] font-semibold shadow-ef-2"
        >
          <FlaskConical size={16} aria-hidden="true" /> Spike
        </button>
      )}
    </div>
  );
}
