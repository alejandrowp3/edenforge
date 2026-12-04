// Generates src/styles/tokens.css from the authoritative src/styles/edenforge.tokens.json.
// Run `pnpm tokens:build` after editing the JSON. A test fails when the files drift apart.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

type Pair = { light: string; dark: string };
type Tokens = {
  color: Record<string, Pair>;
  element: Record<string, { ink: Pair; fill: string }>;
  shadow: Record<string, Pair>;
  radius: Record<string, number>;
  font: { serif: string; sans: string };
  motion: {
    duration: Record<string, number>;
    easing: Record<string, string>;
  };
  bevel: number;
  disabledOpacity: number;
  touch: { min: number };
};

export const tokensPath = "src/styles/edenforge.tokens.json";
export const cssPath = "src/styles/tokens.css";
export const themePath = "src/styles/theme.css";

export function buildTokensCss(t: Tokens) {
  const row = (name: string, value: string | number) =>
    `  --ef-${name}: ${value};\n`;
  const scheme = (mode: "light" | "dark") => {
    let css = "";
    for (const [name, value] of Object.entries(t.color))
      css += row(name, value[mode]);
    for (const [name, value] of Object.entries(t.element)) {
      css += row(`el-${name}`, value.ink[mode]);
      css += row(`el-${name}-fill`, value.fill);
    }
    for (const [name, value] of Object.entries(t.shadow))
      css += row(name, value[mode]);
    return css;
  };
  let base = "";
  base += row(
    "font-serif",
    `var(--font-ef-serif), ${t.font.serif.replace(/^'Source Serif 4', /, "")}`,
  );
  base += row(
    "font-sans",
    `var(--font-ef-sans), ${t.font.sans.replace(/^'Source Sans 3', /, "")}`,
  );
  for (const [name, px] of Object.entries(t.radius))
    base += row(`r-${name}`, `${px}px`);
  base += row("bevel", `${t.bevel}px`);
  for (const [name, ms] of Object.entries(t.motion.duration))
    base += row(`dur-${name}`, `${ms}ms`);
  for (const [name, curve] of Object.entries(t.motion.easing))
    base += row(`ease-${name}`, curve);
  base += row("disabled-opacity", t.disabledOpacity);
  base += row("touch", `${t.touch.min}px`);
  base += row("safe-bottom", "env(safe-area-inset-bottom, 0px)");
  base += row("safe-top", "env(safe-area-inset-top, 0px)");
  return `/* GENERATED from edenforge.tokens.json by scripts/tokens.ts. Do not edit by hand. */
:root, .light {
  color-scheme: light;
${base}${scheme("light")}}
.dark {
  color-scheme: dark;
${scheme("dark")}}
@media (prefers-reduced-motion: reduce) {
  :root { --ef-dur-fast: 0.01ms; --ef-dur-base: 0.01ms; --ef-dur-slow: 0.01ms; --ef-dur-slower: 0.01ms; }
}
`;
}

export function buildThemeCss(t: Tokens) {
  let css = "";
  const line = (a: string, b: string) =>
    (css += `  --${a}: var(--ef-${b});
`);
  for (const n of Object.keys(t.color)) line(`color-${n}`, n);
  for (const n of Object.keys(t.element)) {
    line(`color-el-${n}`, `el-${n}`);
    line(`color-el-${n}-fill`, `el-${n}-fill`);
  }
  for (const n of Object.keys(t.radius)) line(`radius-${n}`, `r-${n}`);
  for (const n of Object.keys(t.shadow))
    line(`shadow-ef-${n.replace("shadow-", "")}`, n);
  for (const n of Object.keys(t.motion.duration))
    line(`duration-${n}`, `dur-${n}`);
  for (const n of Object.keys(t.motion.easing)) line(`ease-${n}`, `ease-${n}`);
  line("font-serif", "font-serif");
  line("font-sans", "font-sans");
  return `/* GENERATED from edenforge.tokens.json by scripts/tokens.ts. Do not edit by hand. */
@theme inline {
${css}}
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const tokens = JSON.parse(readFileSync(tokensPath, "utf8")) as Tokens;
  writeFileSync(cssPath, buildTokensCss(tokens));
  writeFileSync(themePath, buildThemeCss(tokens));
  console.log("Wrote " + cssPath + " and " + themePath);
}
