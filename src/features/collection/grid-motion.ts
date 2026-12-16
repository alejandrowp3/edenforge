import { Component } from "react";
import { reducedMotion, spring } from "../../lib/fx";

// Tiles that stay on screen glide to their new place when the order or the set of visible forms changes.
//
// Positions are read only when `flipKey` changes, never on other commits (typing that keeps the same results, the
// sticky header, an ownership toggle). The "before" positions come from getSnapshotBeforeUpdate, which React calls
// with the old DOM just before it mutates it, so they are never stale after a scroll or a resize. A tile that is
// still gliding is read where it is drawn and its glide is replaced, not stacked, so quick consecutive changes
// continue from the visible position instead of jumping.

type Rects = Map<string, DOMRect>;
const MARGIN = 80;
const LIMIT = 60;
const flights = new WeakMap<HTMLElement, Animation>();

function onScreen(): { tiles: HTMLElement[]; rects: Rects } {
  const tiles = [...document.querySelectorAll<HTMLElement>("[data-tile]")];
  const height = window.innerHeight;
  const rects: Rects = new Map();
  for (const tile of tiles) {
    const box = tile.getBoundingClientRect();
    if (box.bottom < -MARGIN || box.top > height + MARGIN) continue;
    rects.set(tile.dataset.tile!, box);
  }
  return { tiles, rects };
}

export class GridFlip extends Component<{ flipKey: string }> {
  getSnapshotBeforeUpdate(previous: { flipKey: string }): Rects | null {
    if (previous.flipKey === this.props.flipKey || reducedMotion()) return null;
    return onScreen().rects;
  }

  componentDidUpdate(
    _previous: { flipKey: string },
    _state: unknown,
    before: Rects | null,
  ) {
    if (!before || before.size === 0) return;
    // Settle glides still running, so the new positions are read without their transform.
    for (const tile of document.querySelectorAll<HTMLElement>("[data-tile]")) {
      flights.get(tile)?.cancel();
      flights.delete(tile);
    }
    const { tiles, rects: after } = onScreen();
    const feel = spring(260, 24);
    let count = 0;
    for (const tile of tiles) {
      if (count >= LIMIT) break;
      const id = tile.dataset.tile!;
      const from = before.get(id);
      const to = after.get(id);
      if (!from || !to) continue;
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      // A hovered print is lifted a few pixels; that is not a move.
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) continue;
      count += 1;
      const flight = tile.animate(
        [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
        { duration: feel.duration, easing: feel.easing },
      );
      flights.set(tile, flight);
      flight.onfinish = () => flights.delete(tile);
    }
  }

  render() {
    return null;
  }
}
