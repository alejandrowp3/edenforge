import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Design System type scale (src/styles/tailwind.css). Without this, tailwind-merge treats
// text-name-md as a colour and drops it next to text-text.
const scale = [
  "display",
  "h1",
  "h2",
  "h3",
  "name-lg",
  "name-md",
  "name-sm",
  "alias",
  "letter",
  "stat",
  "body",
  "body-serif",
  "small",
  "meta",
  "label",
  "eyebrow",
  "caption",
  "badge",
  "button-primary",
  "button",
];
const merge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: scale }] } },
});

export const cn = (...inputs: ClassValue[]) => merge(clsx(inputs));
