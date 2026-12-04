import { create } from "zustand";
import { persist } from "zustand/middleware";

export type TypeOption = "a" | "b" | "c";
export type LayoutOption = "a" | "b" | "c";

type Spike = {
  type: TypeOption;
  layout: LayoutOption;
  /** Isolated in-memory demo collection. Never touches the player's saved data. */
  demo: boolean;
  open: boolean;
  ready: boolean;
  set: (
    patch: Partial<Pick<Spike, "type" | "layout" | "demo" | "open">>,
  ) => void;
  reset: () => void;
};

export const spikeEnabled =
  process.env.NODE_ENV === "development" ||
  process.env.NEXT_PUBLIC_SPIKE === "1";
const baseline = {
  type: "c" as TypeOption,
  layout: "a" as LayoutOption,
  demo: false,
};

/** Temporary comparison state, kept apart from the collection and the view preferences. */
export const useSpike = create<Spike>()(
  persist(
    (set) => ({
      ...baseline,
      open: false,
      ready: !spikeEnabled,
      set: (patch) => set(patch),
      reset: () => set(baseline),
    }),
    {
      name: "edenforge-spike",
      skipHydration: true,
      partialize: ({ type, layout, demo }) => ({ type, layout, demo }),
      onRehydrateStorage: () => () => useSpike.setState({ ready: true }),
    },
  ),
);
