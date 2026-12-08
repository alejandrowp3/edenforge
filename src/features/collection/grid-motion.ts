import { useLayoutEffect } from "react";
import { reducedMotion, spring } from "../../lib/fx";

// Tiles that stay on screen glide to their new place when filters, sorting, view or density change.
// Only tiles inside the viewport are measured and animated, so a 300 form grid stays cheap.
const memory: { key: string; rects: Map<string, DOMRect> } = {
  key: "",
  rects: new Map(),
};

export function useGridFlip(key: string) {
  useLayoutEffect(() => {
    const tiles = [...document.querySelectorAll<HTMLElement>("[data-tile]")];
    const height = window.innerHeight;
    const now = new Map<string, DOMRect>();
    for (const tile of tiles) {
      const box = tile.getBoundingClientRect();
      if (box.bottom < -80 || box.top > height + 80) continue;
      now.set(tile.dataset.tile!, box);
    }
    const before = memory.key === key ? null : memory.rects;
    const changed = memory.key !== "" && memory.key !== key;
    memory.key = key;
    memory.rects = now;
    if (!changed || !before || reducedMotion()) return;
    const feel = spring(260, 24);
    let count = 0;
    for (const tile of tiles) {
      const from = before.get(tile.dataset.tile!);
      const to = now.get(tile.dataset.tile!);
      if (!from || !to || count > 60) continue;
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
      count += 1;
      tile.animate(
        [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
        { duration: feel.duration, easing: feel.easing },
      );
    }
  });
}
