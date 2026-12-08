/**
 * Damped spring as a CSS linear() easing, so it runs on the compositor. Shared by the token build
 * (scripts/tokens.ts) and the runtime effects (src/lib/fx.ts), so both use the same curves.
 */
export function springCurve(stiffness: number, damping: number) {
  const w0 = Math.sqrt(stiffness);
  const z = damping / (2 * Math.sqrt(stiffness));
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
  return {
    easing: `linear(${points.join(",")})`,
    duration: Math.round(settle * 1000),
  };
}
