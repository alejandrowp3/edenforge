import { flushSync } from "react-dom";

/**
 * Short, one-shot visual effects from the approved 2.0 motion table. Everything here is created on demand,
 * animates transform and opacity only, removes itself when finished and never loops. Particles are capped
 * at 14 per interaction, and nothing runs under prefers-reduced-motion.
 */
export const maxParticles = 14;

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
    colors?: string[];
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
  const hit = springCache.get(key);
  if (hit) return hit;
  const w0 = Math.sqrt(k);
  const z = d / (2 * Math.sqrt(k));
  const x = (t: number) => {
    if (z < 1) {
      const wd = w0 * Math.sqrt(1 - z * z);
      return (
        1 -
        Math.exp(-z * w0 * t) *
          (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t))
      );
    }
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  };
  let settle = 0;
  for (let t = 0; t < 4; t += 1 / 120)
    if (Math.abs(1 - x(t)) > 0.002) settle = t;
  settle = Math.max(settle, 0.12);
  const points = Array.from(
    { length: 45 },
    (_, i) => +x((settle * i) / 44).toFixed(4),
  );
  points[44] = 1;
  const value = {
    easing: `linear(${points.join(",")})`,
    duration: Math.round(settle * 1000),
  };
  springCache.set(key, value);
  return value;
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
