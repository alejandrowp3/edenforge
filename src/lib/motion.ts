// EdenForge motion tokens for motion/react. Values mirror src/styles/edenforge.tokens.json.
import type { Transition } from "motion/react";

export const duration = {
  instant: 0.08,
  fast: 0.14,
  base: 0.2,
  slow: 0.28,
  slower: 0.38,
} as const; // seconds
export const ease = {
  standard: [0.2, 0, 0, 1],
  out: [0.22, 0.8, 0.24, 1],
  in: [0.4, 0, 1, 1],
  emphasized: [0.3, 1.45, 0.5, 1],
} as const;
export const spring = {
  press: { type: "spring", stiffness: 600, damping: 34, mass: 0.6 },
  sheet: { type: "spring", stiffness: 420, damping: 40, mass: 1 },
  pop: { type: "spring", stiffness: 520, damping: 18, mass: 0.7 },
} satisfies Record<string, Transition>;

/** Pass the result of useReducedMotion(). Reduced motion removes movement; opacity-only fades remain. */
export const t = (reduced: boolean) => ({
  press: reduced
    ? { duration: 0 }
    : { duration: duration.instant, ease: ease.out },
  toggle: reduced
    ? { duration: 0 }
    : { duration: duration.fast, ease: ease.out },
  saPop: reduced ? { duration: duration.fast } : spring.pop,
  progress: reduced
    ? { duration: 0 }
    : { duration: duration.slower, ease: ease.standard },
  viewSwap: reduced
    ? { duration: duration.fast }
    : { duration: duration.base, ease: ease.out },
  expand: reduced
    ? { duration: 0 }
    : { duration: duration.slow, ease: ease.standard },
  dialogIn: reduced
    ? { duration: duration.fast }
    : { duration: duration.base, ease: ease.out },
  dialogOut: reduced
    ? { duration: duration.fast }
    : { duration: duration.fast, ease: ease.in },
  sheet: reduced ? { duration: duration.fast } : spring.sheet,
  toast: reduced
    ? { duration: duration.fast }
    : { duration: duration.slow, ease: ease.out },
});
