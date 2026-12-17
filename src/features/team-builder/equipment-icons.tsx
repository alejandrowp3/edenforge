import { createElement, type ComponentType } from "react";
import {
  Award,
  BookOpen,
  Compass,
  Droplets,
  Medal,
  Crosshair,
  Flame,
  Gem,
  Hexagon,
  Heart,
  HandHelping,
  ShieldHalf,
  Sparkles,
  Star,
  Swords,
  SunMoon,
  Zap,
} from "lucide-react";

import { oreFamily, type OreFamily } from "./ore-family.ts";

type Icon = ComponentType<{
  size?: number;
  "aria-hidden"?: boolean;
  className?: string;
}>;

/** One icon per Grasta category, so the four kinds read apart at a glance. Our own marks, not game art. */
const grastaIcons: Record<string, Icon> = {
  attack: Swords,
  life: Heart,
  support: HandHelping,
  special: Star,
  vc: Sparkles,
};
export const grastaIconFor = (category: string | undefined): Icon =>
  (category && grastaIcons[category]) || Hexagon;

const oreIcons: Record<OreFamily, Icon> = {
  default: Gem,
  stance: Swords,
  "light-shadow": SunMoon,
  stat: Zap,
  critical: Crosshair,
  damage: Flame,
  defense: ShieldHalf,
  utility: Compass,
};
export const oreIconFor = (id: string): Icon => oreIcons[oreFamily(id)];

type MarkProps = { size?: number; className?: string };

/** The icon for a Grasta category. A component, so callers do not pick an icon type while rendering. */
export function GrastaMark({
  category,
  size = 18,
  className,
}: MarkProps & { category: string | undefined }) {
  return createElement(grastaIconFor(category), {
    size,
    "aria-hidden": true,
    className,
  });
}

/** The icon for an ore. Typed names, which have no ID, get the plain gem. */
export function OreMark({
  id,
  size = 16,
  className,
}: MarkProps & { id: string | undefined }) {
  return createElement(id ? oreIconFor(id) : Gem, {
    size,
    "aria-hidden": true,
    className,
  });
}

const badgeIcons: Record<string, Icon> = {
  stat: Zap,
  skill: BookOpen,
  ore: Gem,
  "exp-git": Award,
  resist: ShieldHalf,
  "element-resist": Droplets,
  other: Medal,
};

/** The icon for a badge category from the wiki's filter. */
export function BadgeMark({
  category,
  size = 18,
  className,
}: MarkProps & { category: string | undefined }) {
  return createElement((category && badgeIcons[category]) || Medal, {
    size,
    "aria-hidden": true,
    className,
  });
}
