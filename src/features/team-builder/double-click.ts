import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";

type Click = { x: number; y: number; at: number };

// The last click on the page. The picker can open under a click made before it existed, so the workspace keeps this.
let last: (Click & { repeats?: string }) | null = null;

/** Controls marked `data-repeats` are pressed several times in a row on purpose, although each press is a step. */
const repeats = (event: { target: EventTarget | null }) =>
  event.target instanceof Element
    ? event.target.closest<HTMLElement>("[data-repeats]")?.dataset.repeats
    : undefined;

/**
 * Whether a press or click is the second half of a double click or double tap whose first half moved the editor on:
 * the same spot, within the half second Windows allows, and with a step since. Clicks after a slow save, or after
 * choosing with the keyboard, are not.
 */
export function isRepeat(event: Click, first: Click | null, step: number) {
  return (
    first !== null &&
    step >= first.at &&
    event.at - first.at <= 500 &&
    Math.abs(event.x - first.x) <= 40 &&
    Math.abs(event.y - first.y) <= 40
  );
}

const place = (
  event: Pick<MouseEvent, "clientX" | "clientY" | "timeStamp">,
) => ({
  x: event.clientX,
  y: event.clientY,
  at: event.timeStamp,
});

export function useClickMemory() {
  useEffect(() => {
    const remember = (event: globalThis.MouseEvent) => {
      if (event.detail !== 0)
        last = { ...place(event), repeats: repeats(event) };
    };
    // Bubbling, so a handler compares a click with the one before it.
    window.addEventListener("click", remember);
    return () => window.removeEventListener("click", remember);
  }, []);
}

/**
 * The second half of a double click or double tap lands on whatever has just appeared under the pointer. It is not a
 * choice, so it does nothing and takes no focus from the search. Clicks elsewhere and keyboard clicks (detail 0) count.
 * The returned handler is for both mousedown and click, in the capture phase.
 */
export function useSettled(step: string) {
  const since = useRef(0);
  const held = useRef(false);
  useLayoutEffect(() => {
    since.current = performance.now();
  }, [step]);
  return (event: MouseEvent) => {
    if (event.detail === 0) return;
    const now = place(event);
    const again = repeats(event);
    const repeat =
      !(again && again === last?.repeats) && isRepeat(now, last, since.current);
    // A press that was ignored has no click either, however late it is released.
    const ignored = repeat || (event.type === "click" && held.current);
    held.current = event.type === "mousedown" && repeat;
    if (!ignored) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "click") {
      // A third click in the same burst is measured from this one.
      last = now;
      since.current = now.at;
    }
  };
}
