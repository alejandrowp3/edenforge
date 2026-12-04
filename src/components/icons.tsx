import {
  Axe,
  Circle,
  CircleHelp,
  Crosshair,
  Droplet,
  Flame,
  Gem,
  Hammer,
  Moon,
  Mountain,
  Sparkles,
  Swords,
  Wind,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { clsx } from "clsx";

export const elementLabels: Record<string, string> = {
  none: "Non-elemental",
  unknown: "Unknown element",
};
export const weaponLabels: Record<string, string> = { ax: "Axe" };
export const titleCase = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

const elementIcons: Record<string, LucideIcon> = {
  fire: Flame,
  water: Droplet,
  earth: Mountain,
  wind: Wind,
  thunder: Zap,
  shade: Moon,
  crystal: Gem,
  none: Circle,
  unknown: CircleHelp,
};
const weaponIcons: Record<string, LucideIcon> = {
  sword: Swords,
  katana: Swords,
  lance: Swords,
  ax: Axe,
  bow: Crosshair,
  fists: Swords,
  hammer: Hammer,
  staff: Sparkles,
};
// Literal class names so Tailwind can see them.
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

export function ElementIcon({
  element = "unknown",
  size = 14,
  className,
}: {
  element?: string;
  size?: number;
  className?: string;
}) {
  const Icon = elementIcons[element] ?? CircleHelp;
  return (
    <Icon
      aria-hidden="true"
      size={size}
      strokeWidth={1.9}
      className={clsx(elementInk[element] ?? elementInk.unknown, className)}
    />
  );
}

export function ElementLabel({
  element,
  size = 14,
}: {
  element?: string;
  size?: number;
}) {
  const key = element ?? "unknown";
  return (
    <span className="inline-flex items-center gap-1">
      <ElementIcon element={key} size={size} />
      <span className={elementInk[key] ?? elementInk.unknown}>
        {elementLabels[key] ?? titleCase(key)}
      </span>
    </span>
  );
}

export function WeaponIcon({
  weapon,
  size = 14,
  className,
}: {
  weapon: string;
  size?: number;
  className?: string;
}) {
  const Icon = weaponIcons[weapon] ?? Swords;
  return (
    <Icon
      aria-hidden="true"
      size={size}
      strokeWidth={1.9}
      className={className}
    />
  );
}

/** Four-point Stellar Awakening star. Filled when recorded, dashed outline when not. */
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
      className={className}
    >
      <path
        d="M12 2c.8 6 4 9.2 10 10-6 .8-9.2 4-10 10-.8-6-4-9.2-10-10 6-.8 9.2-4 10-10z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeDasharray={dashed ? "2.4 2.2" : undefined}
      />
    </svg>
  );
}

/** Ownership seal: filled teal disc with a check, or a dashed empty ring. */
export function SealGlyph({
  size = 18,
  owned,
  className,
}: {
  size?: number;
  owned: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
    >
      {owned ? (
        <>
          <circle cx="12" cy="12" r="11" fill="var(--ef-owned)" />
          <path
            d="M7 12.4l3.3 3.3L17 8.8"
            fill="none"
            stroke="var(--ef-on-owned)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <circle
          cx="12"
          cy="12"
          r="10"
          fill="none"
          stroke="var(--ef-missing-border)"
          strokeWidth="1.6"
          strokeDasharray="3 2.6"
        />
      )}
    </svg>
  );
}
