import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";

// Where the last click landed. The picker can open under a click made before it existed, so the workspace keeps this.
const last = { x: Number.NaN, y: Number.NaN };

/** Whether a pointer event is the second half of the double click or double tap that caused the last step. */
export function isRepeat(
  event: { x: number; y: number; at: number },
  step: { x: number; y: number; at: number },
) {
  return (
    event.at - step.at <= 400 &&
    Math.abs(event.x - step.x) <= 40 &&
    Math.abs(event.y - step.y) <= 40
  );
}

export function useClickMemory() {
  useEffect(() => {
    const remember = (event: globalThis.MouseEvent) => {
      if (event.detail === 0) return;
      last.x = event.clientX;
      last.y = event.clientY;
    };
    // Bubbling, so a handler compares a click with the one before it.
    window.addEventListener("click", remember);
    return () => window.removeEventListener("click", remember);
  }, []);
}

/**
 * The second half of a double click or double tap lands on whatever has just appeared under the pointer. It is not a
 * choice, so it does nothing and takes no focus from the search. Clicks elsewhere and keyboard clicks (detail 0) count.
 */
export function useSettled(step: string) {
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = performance.now();
  }, [step]);
  return (event: MouseEvent) => {
    if (event.detail === 0) return;
    const now = { x: event.clientX, y: event.clientY, at: event.timeStamp };
    if (!isRepeat(now, { ...last, at: since.current })) return;
    event.preventDefault();
    event.stopPropagation();
  };
}
