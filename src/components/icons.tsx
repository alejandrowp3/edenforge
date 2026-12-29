import { clsx } from "clsx";
import type { ReactNode } from "react";
import { GameIcon } from "./game-icon";
import {
  checkPath,
  elementPaths,
  paths,
  starPath,
  weaponPaths,
} from "./icon-paths";

export const elementLabels: Record<string, string> = Object.fromEntries(
  Object.entries(elementPaths).map(([key, [label]]) => [key, label]),
);
export const weaponLabels: Record<string, string> = Object.fromEntries(
  Object.entries(weaponPaths).map(([key, [label]]) => [key, label]),
);
export const titleCase = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

export function PathIcon({
  d,
  size = 18,
  stroke = 1.8,
  className,
  fill = "none",
}: {
  d: string;
  size?: number;
  stroke?: number;
  className?: string;
  fill?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={clsx("shrink-0", className)}
    >
      <path d={d} />
    </svg>
  );
}

export function NavIcon({
  name,
  size = 18,
  className,
}: {
  name: keyof typeof paths;
  size?: number;
  className?: string;
}) {
  return <PathIcon d={paths[name]} size={size} className={className} />;
}

// Literal class names so Tailwind generates them.
const elementInk: Record<string, string> = {
  fire: "text-el-fire",
  water: "text-el-water",
  earth: "text-el-earth",
  wind: "text-el-wind",
  thunder: "text-el-thunder",
  shade: "text-el-shade",
  crystal: "text-el-crystal",
  none: "text-el-none",
  unknown: "text-el-unknown",
};
export const elementKey = (element?: string) =>
  element && elementPaths[element] ? element : "unknown";

export function ElementIcon({
  element,
  size = 14,
  className,
  drawn = false,
}: {
  element?: string;
  size?: number;
  className?: string;
  /** Always the drawing. The game's icons differ only in color, so without a name beside them they do not say enough. */
  drawn?: boolean;
}) {
  const key = elementKey(element);
  const drawing = (
    <PathIcon
      d={elementPaths[key][1]}
      size={size}
      stroke={2}
      className={clsx(elementInk[key], className)}
    />
  );
  if (drawn) return drawing;
  return (
    <GameIcon
      name={"element-" + key}
      size={size}
      className={className}
      fallback={drawing}
    />
  );
}

/** Element glyph and name, tinted with the element's accessible ink. */
export function ElementLabel({
  element,
  size = 14,
}: {
  element?: string;
  size?: number;
}) {
  const key = elementKey(element);
  return (
    <span className="inline-flex items-center gap-1.5">
      <ElementIcon element={key} size={size} />
      <span>{elementPaths[key][0]}</span>
    </span>
  );
}

export function WeaponIcon({
  weapon,
  size = 14,
  className,
}: {
  weapon?: string;
  size?: number;
  className?: string;
}) {
  const entry = weapon ? weaponPaths[weapon] : undefined;
  const drawn = (
    <PathIcon d={entry?.[1] ?? ""} size={size} className={className} />
  );
  return weapon && entry ? (
    <GameIcon
      name={"weapon-" + weapon}
      size={size}
      className={className}
      fallback={drawn}
    />
  ) : (
    drawn
  );
}

export const weaponName = (weapon?: string) =>
  weapon ? (weaponPaths[weapon]?.[0] ?? titleCase(weapon)) : "—";

/** Accessory type: the in-game icon when published, otherwise the glyph the caller already drew. */
export function ArmorIcon({
  armor,
  size = 14,
  fallback,
}: {
  armor?: string;
  size?: number;
  fallback: ReactNode;
}) {
  return armor ? (
    <GameIcon name={"armor-" + armor} size={size} fallback={fallback} />
  ) : (
    <>{fallback}</>
  );
}

/** Light or Shadow alignment: the in-game icon when published, otherwise the drawn sun or moon. */
export function AlignmentIcon({
  alignment,
  size = 14,
  stroke = 1.9,
  className,
}: {
  alignment: "light" | "shadow";
  size?: number;
  stroke?: number;
  className?: string;
}) {
  return (
    <GameIcon
      name={"alignment-" + alignment}
      size={size}
      className={className}
      fallback={
        <PathIcon
          d={alignment === "light" ? paths.sun : paths.moon}
          size={size}
          stroke={stroke}
          className={className}
        />
      }
    />
  );
}

/** Four-point Stellar Awakening star. Filled when recorded, dashed outline when eligibility is unknown. */
export function StarGlyph({
  size = 16,
  filled = false,
  dashed = false,
  className,
}: {
  size?: number;
  filled?: boolean;
  dashed?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className={clsx("shrink-0", className)}
    >
      <path
        d={starPath}
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeDasharray={dashed ? "2.5 2" : undefined}
      />
    </svg>
  );
}

/** Ownership seal: filled teal disc with a check when owned, dashed empty ring otherwise. Never colour alone. */
export function SealGlyph({
  size = 18,
  owned,
  className,
  tone = "owned",
}: {
  size?: number;
  owned: boolean;
  className?: string;
  tone?: "owned" | "current";
}) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={clsx(
        "grid shrink-0 place-items-center rounded-full border-[1.5px]",
        owned
          ? tone === "owned"
            ? "border-owned bg-owned"
            : "border-current"
          : "border-dashed border-missing-border",
        className,
      )}
    >
      <svg
        width={size * 0.6}
        height={size * 0.6}
        viewBox="0 0 24 24"
        fill="none"
        stroke={tone === "owned" ? "var(--ef-on-owned)" : "currentColor"}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: owned ? 1 : 0 }}
      >
        <path d={checkPath} />
      </svg>
    </span>
  );
}
