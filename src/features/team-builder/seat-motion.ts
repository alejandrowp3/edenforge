import { useLayoutEffect } from "react";
import {
  burst,
  bursts,
  centreOf,
  curve,
  play,
  reducedMotion,
  settle,
} from "../../lib/fx";

type Rects = { team: string; rects: Map<string, DOMRect> };
const memory: { current: Rects | null } = { current: null };
const placed: { from: { id: string; rect: DOMRect } | null } = {
  from: null,
};

/** Remembers where a picked character sat in the roster so it can fly from there to its seat. */
export function rememberPickSource(id: string) {
  const row = document.querySelector(`[data-form-id="${CSS.escape(id)}"]`);
  placed.from = row ? { id, rect: row.getBoundingClientRect() } : null;
}

/** Drops the remembered source when a placement did not complete, so no stale landing can play. */
export function clearPickSource() {
  placed.from = null;
}

/** Seats glide to their new position (FLIP) and a character placed from the picker lands with a halo. */
export function useSeatMotion(teamId: string) {
  useLayoutEffect(() => {
    const root = document.getElementById("formation-title")?.closest("section");
    if (!root) return;
    const origin = root.getBoundingClientRect();
    const now = new Map<string, DOMRect>();
    const seats = [...root.querySelectorAll<HTMLElement>("[data-flip]")];
    for (const seat of seats) {
      const box = seat.getBoundingClientRect();
      now.set(
        seat.dataset.flip!,
        new DOMRect(
          box.left - origin.left,
          box.top - origin.top,
          box.width,
          box.height,
        ),
      );
    }
    const before = memory.current;
    memory.current = { team: teamId, rects: now };
    if (!before || before.team !== teamId || reducedMotion()) return;
    const fresh: HTMLElement[] = [];
    for (const seat of seats) {
      const id = seat.dataset.flip!;
      const to = now.get(id)!;
      const from = before.rects.get(id);
      if (!from) {
        fresh.push(seat);
        continue;
      }
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      const feel = curve("settle");
      seat.animate(
        [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
        { duration: feel.duration, easing: feel.easing },
      );
    }
    const source = placed.from;
    // The landing belongs to the confirmed placement of exactly this form, never to elapsed time.
    if (fresh.length === 1 && source && fresh[0].dataset.flip === source.id) {
      const seat = fresh[0];
      placed.from = null;
      const to = seat.getBoundingClientRect();
      const dx = source.rect.left - to.left;
      const dy = source.rect.top - to.top;
      const feel = curve("lift");
      seat.animate(
        [
          {
            transform: `translate(${dx}px,${dy}px) scale(${Math.min(1, source.rect.width / to.width)})`,
            opacity: 0.4,
          },
          { transform: "none", opacity: 1 },
        ],
        { duration: feel.duration, easing: feel.easing },
      );
      window.setTimeout(() => {
        settle(seat, 0.94);
        play(
          seat.querySelector('[data-fx="halo"]'),
          [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }],
          { duration: 800 },
        );
        const [x, y] = centreOf(seat);
        burst(x, y - 20, bursts.seat);
      }, feel.duration * 0.55);
    }
  });
}
