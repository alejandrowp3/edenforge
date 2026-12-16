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

// Only the tiles near the viewport are measured. Tiles are in reading order, so their resting tops never decrease: a
// binary search finds the first one that reaches the viewport, and the walk stops at the first one below it. That is
// about log2(n) + the visible tiles instead of every tile in the collection (332 today). A tile still gliding is drawn
// away from its resting place, so it is always measured too, wherever it is.
function onScreen(): { tiles: HTMLElement[]; rects: Rects } {
  const tiles = [...document.querySelectorAll<HTMLElement>("[data-tile]")];
  const height = window.innerHeight;
  const rects: Rects = new Map();
  const keep = (tile: HTMLElement, box: DOMRect) => {
    if (box.bottom >= -MARGIN && box.top <= height + MARGIN)
      rects.set(tile.dataset.tile!, box);
  };
  let low = 0;
  let high = tiles.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (tiles[middle].getBoundingClientRect().bottom < -MARGIN)
      low = middle + 1;
    else high = middle;
  }
  // Back up one row's worth in case a neighbour on the same row ends a little lower.
  for (let i = Math.max(0, low - 12); i < tiles.length; i++) {
    const box = tiles[i].getBoundingClientRect();
    if (box.top > height + MARGIN && !flights.has(tiles[i])) break;
    keep(tiles[i], box);
  }
  for (const tile of tiles)
    if (flights.has(tile) && !rects.has(tile.dataset.tile!))
      keep(tile, tile.getBoundingClientRect());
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
