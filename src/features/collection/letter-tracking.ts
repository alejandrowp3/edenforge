/**
 * The alphabetical index's reading position, kept out of React state so that scrolling does not re-render the
 * Collection. Only the rail and the letter sheet subscribe (with `useSyncExternalStore`).
 */
export function letterStore(initial: string) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: string) {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type LetterStore = ReturnType<typeof letterStore>;

/**
 * The last of `count` items in document order whose top is at or above `line`, or -1. Tops only grow with the index,
 * so a binary search reads about log2(count) tops instead of all of them.
 */
export function lastAtOrAbove(
  count: number,
  topOf: (index: number) => number,
  line: number,
) {
  let low = 0;
  let high = count - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (topOf(middle) <= line) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/**
 * Whether a box (relative to the scroll container's top) still shows on screen below the toolbar line: some of it is
 * under the line and its top is above the bottom edge.
 */
export function onScreenBelow(
  box: { top: number; bottom: number },
  line: number,
  height: number,
) {
  return box.bottom > line && box.top < height;
}
