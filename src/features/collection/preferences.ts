import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { z } from "zod";
import { syncViewAttribute, viewStorageKey } from "./view-attribute";

export const viewModes = ["codex", "grid"] as const;
export const densities = ["auto", "compact", "comfortable"] as const;
const stored = z.strictObject({
  view: z.enum(viewModes),
  density: z.enum(densities),
});
export type ViewMode = (typeof viewModes)[number];
export type Density = (typeof densities)[number];

type Preferences = z.infer<typeof stored> & {
  ready: boolean;
  setView: (view: ViewMode) => void;
  setDensity: (density: Density) => void;
};

/** Device-level presentation preferences. Never part of exports, shares or collection storage. */
export const usePreferences = create<Preferences>()(
  persist(
    (set) => ({
      view: "codex",
      density: "comfortable",
      ready: false,
      setView: (view) => set({ view }),
      setDensity: (density) => set({ density }),
    }),
    {
      name: viewStorageKey,
      version: 1,
      skipHydration: true,
      storage: createJSONStorage(() => ({
        getItem: (key) => {
          try {
            return window.localStorage.getItem(key);
          } catch {
            return null;
          }
        },
        setItem: (key, value) => {
          try {
            window.localStorage.setItem(key, value);
          } catch {
            // Presentation preferences are optional; keep them for this tab only.
          }
        },
        removeItem: (key) => {
          try {
            window.localStorage.removeItem(key);
          } catch {
            // Ignore unavailable storage.
          }
        },
      })),
      partialize: ({ view, density }) => ({ view, density }),
      merge: (saved, current) => {
        const parsed = stored.safeParse(saved);
        return parsed.success ? { ...current, ...parsed.data } : current;
      },
      onRehydrateStorage: () => () => usePreferences.setState({ ready: true }),
    },
  ),
);

// Keep the placeholder view (see view-attribute.ts) in step with a change made in this tab.
if (typeof window !== "undefined")
  usePreferences.subscribe(({ view, density, ready }, previous) => {
    if (
      ready &&
      (view !== previous.view ||
        density !== previous.density ||
        ready !== previous.ready)
    )
      syncViewAttribute(view, density);
  });
