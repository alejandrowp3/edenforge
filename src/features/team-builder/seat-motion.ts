import { Component } from "react";
import {
  burst,
  bursts,
  centreOf,
  curve,
  play,
  reducedMotion,
  settle,
} from "../../lib/fx";

// Seats glide to their new position (FLIP) and a character placed from the picker lands with a halo.
//
// Positions are read only when the seating changes (which form sits where) or the picker opens or closes beside the
// formation (which moves every seat), from the old DOM just before
// React mutates it (getSnapshotBeforeUpdate) and from the new DOM right after. They are kept relative to the formation,
// so a scroll between the two readings does not count as a move. The previous version measured on every render and
// stored the result: a render during a flight (a save settling, focus moving) recorded the seat where the animation
// was drawing it, and the next render played a second FLIP of several hundred pixels from that point, which is the
// flight "from off-screen" seen in the Collector's Edition audit. A glide still running is now read where it is drawn
// and replaced, never stacked.

type Box = { left: number; top: number; width: number; height: number };
type Seats = Map<string, Box>;

const flights = new WeakMap<HTMLElement, Animation>();
const placed: { from: { id: string; box: Box } | null } = { from: null };

function formation() {
  return document.getElementById("formation-title")?.closest("section");
}

function relative(rect: DOMRect, origin: DOMRect): Box {
  return {
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    width: rect.width,
    height: rect.height,
  };
}

function measure(root: Element): { seats: HTMLElement[]; boxes: Seats } {
  const origin = root.getBoundingClientRect();
  const seats = [...root.querySelectorAll<HTMLElement>("[data-flip]")];
  const boxes: Seats = new Map();
  for (const seat of seats)
    boxes.set(
      seat.dataset.flip!,
      relative(seat.getBoundingClientRect(), origin),
    );
  return { seats, boxes };
}

/** Remembers where a picked character sat in the roster so it can fly from there to its seat. */
export function rememberPickSource(id: string) {
  const row = document.querySelector(`[data-form-id="${CSS.escape(id)}"]`);
  const root = formation();
  placed.from =
    row && root
      ? {
          id,
          box: relative(
            row.getBoundingClientRect(),
            root.getBoundingClientRect(),
          ),
        }
      : null;
}

/** Drops the remembered source when a placement did not complete, so no stale landing can play. */
export function clearPickSource() {
  placed.from = null;
}

type Props = {
  teamId: string;
  /** Which form sits where. */
  seating: string;
  /** The picker is open beside the formation, which narrows it: opening or closing it moves every seat. */
  narrowed: boolean;
};

export class SeatMotion extends Component<Props> {
  getSnapshotBeforeUpdate(
    previous: Props,
  ): { boxes: Seats; reseated: boolean } | null {
    if (
      previous.teamId !== this.props.teamId ||
      (previous.seating === this.props.seating &&
        previous.narrowed === this.props.narrowed) ||
      reducedMotion()
    )
      return null;
    const root = formation();
    return root
      ? {
          boxes: measure(root).boxes,
          reseated: previous.seating !== this.props.seating,
        }
      : null;
  }

  componentDidUpdate(
    previous: Props,
    _state: unknown,
    snapshot: { boxes: Seats; reseated: boolean } | null,
  ) {
    if (previous.teamId !== this.props.teamId) placed.from = null;
    if (!snapshot) return;
    const root = formation();
    if (!root) return;
    const before = snapshot.boxes;
    // A new seating replaces flights still running (they are read where they are drawn, then restarted from there).
    // When only the formation's width changed, a seat already in flight keeps its flight: its end point follows the
    // new layout by itself, and a landing keeps its halo.
    const busy = new Set<HTMLElement>();
    for (const seat of root.querySelectorAll<HTMLElement>("[data-flip]")) {
      const flight = flights.get(seat);
      if (!flight) continue;
      if (snapshot.reseated) {
        flight.cancel();
        flights.delete(seat);
      } else busy.add(seat);
    }
    const { seats, boxes: after } = measure(root);
    const fresh: HTMLElement[] = [];
    for (const seat of seats) {
      if (busy.has(seat)) continue;
      const id = seat.dataset.flip!;
      const to = after.get(id)!;
      const from = before.get(id);
      if (!from) {
        fresh.push(seat);
        continue;
      }
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      fly(
        seat,
        [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
        curve("settle"),
      );
    }
    const source = placed.from;
    // The landing belongs to the confirmed placement of exactly this form, never to elapsed time.
    if (fresh.length !== 1 || !source || fresh[0].dataset.flip !== source.id)
      return;
    const seat = fresh[0];
    placed.from = null;
    const to = after.get(source.id)!;
    const dx = source.box.left - to.left;
    const dy = source.box.top - to.top;
    const feel = curve("lift");
    const flight = fly(
      seat,
      [
        {
          transform: `translate(${dx}px,${dy}px) scale(${Math.min(1, source.box.width / to.width)})`,
          opacity: 0.4,
        },
        { transform: "none", opacity: 1 },
      ],
      feel,
    );
    window.setTimeout(() => {
      // A later change replaced this landing: its halo would celebrate a seat that is no longer arriving.
      if (!seat.isConnected || flight.playState === "idle") return;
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

  render() {
    return null;
  }
}

function fly(
  seat: HTMLElement,
  keyframes: Keyframe[],
  feel: { duration: number; easing: string },
) {
  const flight = seat.animate(keyframes, {
    duration: feel.duration,
    easing: feel.easing,
  });
  flights.set(seat, flight);
  flight.onfinish = () => {
    if (flights.get(seat) === flight) flights.delete(seat);
  };
  return flight;
}
