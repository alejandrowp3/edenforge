import { flushSync } from "react-dom";
import { fxTokens } from "./fx-tokens.ts";
import { springCurve } from "./spring.ts";

/**
 * Short, one-shot visual effects from the approved 2.0 motion table. Everything here is created on demand,
 * animates transform and opacity only, removes itself when finished and never loops. Particles are capped
 * at 14 per interaction, and nothing runs under prefers-reduced-motion.
 */
/** Particle presets from the design tokens, e.g. burst(x, y, bursts.owned). */
export const bursts = fxTokens.burst;
export const fxTime = fxTokens.duration;
/** Named springs from the design tokens: curve("stamp"), curve("lift")… */
export const curve = (name: keyof typeof fxTokens.curve) =>
  spring(fxTokens.curve[name].stiffness, fxTokens.curve[name].damping);
/** [stiffness, damping] of a named spring, for pop(). */
export const tune = (name: keyof typeof fxTokens.curve): [number, number] => [
  fxTokens.curve[name].stiffness,
  fxTokens.curve[name].damping,
];
export const maxParticles = fxTokens.maxParticles;

export const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let layer: HTMLElement | null = null;
let layerTop: Element | null = null;
let alive = 0;

/**
 * One fixed, click-through layer for every effect. It is a manual popover so it sits in the top layer: a modal
 * dialog (the Share sheet) would otherwise cover particles appended to the page. It is shown again whenever a
 * different modal dialog is on top, so effects stay above whatever the player is looking at.
 */
function fxLayer() {
  const top = document.querySelector("dialog:modal");
  if (layer?.isConnected && layerTop === top) return layer;
  if (!layer?.isConnected) {
    layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    layer.popover = "manual";
    layer.style.cssText =
      "position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:transparent;overflow:hidden;pointer-events:none;color:inherit";
    document.body.appendChild(layer);
  }
  layerTop = top;
  try {
    if (layer.matches(":popover-open")) layer.hidePopover();
    layer.showPopover();
  } catch {
    layer.style.zIndex = "2147483000";
  }
  return layer;
}

/** Viewport point of an interaction; keyboard activation falls back to the centre of the control. */
export function pointOf(event: {
  clientX: number;
  clientY: number;
  currentTarget: EventTarget | null;
}): [number, number] {
  if (event.clientX || event.clientY) return [event.clientX, event.clientY];
  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    const box = target.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  }
  return [0, 0];
}

export function centreOf(
  element: Element | null | undefined,
): [number, number] {
  if (!element) return [0, 0];
  const box = element.getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2];
}

export function burst(
  x: number,
  y: number,
  options: {
    n?: number;
    colors?: readonly string[];
    dist?: number;
    size?: number;
    star?: boolean;
  } = {},
) {
  if (reducedMotion()) return;
  const host = fxLayer();
  // At most 14 temporary particles exist at once, however many interactions overlap.
  const n = Math.min(options.n ?? 12, maxParticles - alive);
  if (n <= 0) return;
  const colors = options.colors ?? ["#E3CB8F"];
  const dist = options.dist ?? 46;
  const size = options.size ?? 6;
  for (let i = 0; i < n; i++) {
    const dot = document.createElement("span");
    const angle = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const reach = dist * (0.7 + Math.random() * 0.5);
    dot.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${size}px;margin:-${size / 2}px 0 0 -${size / 2}px;background:${colors[i % colors.length]};${
      options.star
        ? "clip-path:polygon(50% 0,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 38%);"
        : "border-radius:50%;"
    }`;
    host.appendChild(dot);
    alive += 1;
    const run = dot.animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        {
          transform: `translate(${Math.cos(angle) * reach}px,${Math.sin(angle) * reach}px) scale(.2)`,
          opacity: 0,
        },
      ],
      {
        duration: 560 + Math.random() * 240,
        easing: "cubic-bezier(.15,.7,.3,1)",
      },
    );
    const done = () => {
      dot.remove();
      alive -= 1;
    };
    run.onfinish = done;
    run.oncancel = done;
  }
}

export function ring(x: number, y: number, color: string, size = 90) {
  if (reducedMotion()) return;
  const dot = document.createElement("span");
  dot.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${size}px;margin:-${size / 2}px 0 0 -${size / 2}px;border-radius:50%;border:2px solid ${color}`;
  fxLayer().appendChild(dot);
  const run = dot.animate(
    [
      { transform: "scale(.3)", opacity: 0.9 },
      { transform: "scale(1.5)", opacity: 0 },
    ],
    { duration: 620, easing: "cubic-bezier(.2,.7,.3,1)" },
  );
  run.onfinish = () => dot.remove();
}

/** Spring-like overshoot, expressed as a CSS linear() easing so it runs on the compositor. */
const springCache = new Map<string, { easing: string; duration: number }>();
export function spring(k = 300, d = 24) {
  const key = `${k}/${d}`;
  let hit = springCache.get(key);
  if (!hit) {
    hit = springCurve(k, d);
    springCache.set(key, hit);
  }
  return hit;
}

export function pop(
  element: Element | null | undefined,
  tune: [number, number] = [520, 15],
) {
  if (!element?.animate) return;
  if (reducedMotion()) {
    element.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 160 });
    return;
  }
  const s = spring(...tune);
  element.animate([{ transform: "scale(.55)" }, { transform: "scale(1)" }], {
    duration: s.duration,
    easing: s.easing,
  });
}

export function settle(element: Element | null | undefined, from = 0.94) {
  if (!element?.animate || reducedMotion()) return;
  const s = spring(420, 16);
  element.animate(
    [{ transform: `scale(${from})` }, { transform: "scale(1)" }],
    { duration: s.duration, easing: s.easing },
  );
}

/** Replays a keyframe once on an element, such as the light sweep or the golden halo. */
export function play(
  element: Element | null | undefined,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
) {
  if (!element?.animate || reducedMotion()) return;
  element.animate(frames, options);
}

/**
 * Runs a state change inside a View Transition when the browser supports it, so shared elements glide and the
 * rest cross-fades. The update is flushed synchronously so the new frame is the real next state.
 */
export function transition(update: () => void) {
  const start = (
    document as Document & {
      startViewTransition?: (callback: () => void) => {
        finished: Promise<void>;
      };
    }
  ).startViewTransition;
  if (!start || reducedMotion()) {
    update();
    return Promise.resolve();
  }
  try {
    return start
      .call(document, () => flushSync(update))
      .finished.catch(() => undefined);
  } catch {
    update();
    return Promise.resolve();
  }
}

/*
 * The portrait shared by a gallery tile and the Astrolabe. It used to ride a document View Transition, which captures
 * the whole page before and after the change; with the gallery's content-visibility that capture cost 0.8–1.9 s of
 * layout per open and close (Recovery R1/R2). Here only two boxes move, on transform and opacity: a clone of the tile
 * art (outside the gallery, whose containment would clip it) and the real sphere, while the Astrolabe fades. One
 * flight at a time: starting another, or any close, lands the one in the air at once.
 */
const glide = { duration: 520, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
let flight: { animations: Animation[]; land: () => void } | null = null;

/** Ends the flight in the air (if any) in its final state. */
export function landFlight() {
  const current = flight;
  flight = null;
  current?.land();
}

const travel = (from: DOMRect, to: DOMRect) =>
  `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
const onScreen = (rect: DOMRect) =>
  rect.width > 0 &&
  rect.bottom > 0 &&
  rect.right > 0 &&
  rect.top < window.innerHeight &&
  rect.left < window.innerWidth;

function ghostOf(art: Element, at: DOMRect) {
  const ghost = art.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("data-art");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${at.left}px`,
    top: `${at.top}px`,
    width: `${at.width}px`,
    height: `${at.height}px`,
    margin: "0",
    zIndex: "40",
    pointerEvents: "none",
    overflow: "hidden",
    transformOrigin: "0 0",
    viewTransitionName: "none",
  });
  document.body.append(ghost);
  return ghost;
}

function fly(animations: Animation[], cleanup: () => void) {
  let landed = false;
  const land = () => {
    if (landed) return;
    landed = true;
    if (flight?.land === land) flight = null;
    cleanup();
    for (const animation of animations) animation.cancel();
  };
  flight = { animations, land };
  return Promise.all(animations.map((a) => a.finished))
    .catch(() => undefined)
    .then(land);
}

/**
 * Opens the Astrolabe from a tile: `open` renders it (synchronously), then the art glides from the tile to the
 * sphere. Without motion, or when the tile is not on screen, the Astrolabe simply appears.
 */
export function flyOpen(
  art: HTMLElement | null,
  open: () => void,
  find: () => { sphere?: HTMLElement | null; surface?: HTMLElement | null },
) {
  landFlight();
  const from = art?.getBoundingClientRect();
  flushSync(open);
  const { sphere, surface } = find();
  if (
    !art ||
    !from ||
    !sphere ||
    !surface ||
    reducedMotion() ||
    !onScreen(from)
  )
    return Promise.resolve();
  const to = sphere.getBoundingClientRect();
  if (!to.width) return Promise.resolve();
  const ghost = ghostOf(art, from);
  art.style.visibility = "hidden";
  return fly(
    [
      surface.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 320,
        easing: glide.easing,
      }),
      sphere.animate(
        [
          { transformOrigin: "0 0", transform: travel(from, to) },
          { transformOrigin: "0 0", transform: "none" },
        ],
        glide,
      ),
      ghost.animate(
        [
          { transform: "none", borderRadius: "0", opacity: 1 },
          { opacity: 1, offset: 0.35 },
          { transform: travel(to, from), borderRadius: "50%", opacity: 0 },
        ],
        glide,
      ),
    ],
    () => {
      ghost.remove();
      art.style.visibility = "";
    },
  );
}

/**
 * Closes the Astrolabe towards its tile: the sphere glides back while the Astrolabe fades, then `close` unmounts it.
 * Without motion, or when the tile is not on screen, it closes at once.
 */
export function flyClose(
  sphere: HTMLElement | null | undefined,
  surface: HTMLElement | null | undefined,
  art: HTMLElement | null,
  close: () => void,
) {
  landFlight();
  const from = sphere?.getBoundingClientRect();
  const to = art?.getBoundingClientRect();
  if (
    !sphere ||
    !surface ||
    !art ||
    !from?.width ||
    !to ||
    reducedMotion() ||
    !onScreen(to)
  ) {
    flushSync(close);
    return Promise.resolve();
  }
  const ghost = ghostOf(art, to);
  art.style.visibility = "hidden";
  surface.style.pointerEvents = "none";
  return fly(
    [
      surface.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 320,
        easing: glide.easing,
        fill: "forwards",
      }),
      sphere.animate(
        [
          { transformOrigin: "0 0", transform: "none" },
          { transformOrigin: "0 0", transform: travel(to, from) },
        ],
        { ...glide, fill: "forwards" },
      ),
      ghost.animate(
        [
          { transform: travel(from, to), borderRadius: "50%", opacity: 0 },
          { opacity: 1, offset: 0.45 },
          { transform: "none", borderRadius: "0", opacity: 1 },
        ],
        glide,
      ),
    ],
    () => {
      flushSync(close);
      ghost.remove();
      art.style.visibility = "";
    },
  );
}
