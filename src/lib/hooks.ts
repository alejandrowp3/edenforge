import { useSyncExternalStore } from "react";

/** Reads a CSS media query without a hydration mismatch (server value: false). */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const useIsLarge = () => useMediaQuery("(min-width: 64rem)");
export const useIsMedium = () => useMediaQuery("(min-width: 40rem)");
