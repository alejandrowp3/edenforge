export type OreFamily =
  | "default"
  | "stance"
  | "light-shadow"
  | "stat"
  | "critical"
  | "damage"
  | "defense"
  | "utility";

const stances = [
  "biting-shade",
  "crystalline",
  "dazzling-slash",
  "magic-fates",
  "piercing-flash",
  "raging-fire",
  "roaring-bash",
  "sacred-water",
  "thundering",
  "torn-earth",
  "wind-king",
];
const utility = [
  "af-after-victory",
  "cloud-cover",
  "enemy-encounters",
  "individual-exp",
  "improve-restore-skill",
  "nine-lives",
];

/** What kind of effect an ore has, from its ID, to choose an icon and group the picker. Unknown ores read as damage. */
export function oreFamily(id: string): OreFamily {
  if (id === "dormant-ore") return "default";
  if (stances.some((s) => id.startsWith(s))) return "stance";
  if (
    id.startsWith("light-shadow-") ||
    id.startsWith("power-of-fate-") ||
    id.startsWith("resonant-power-")
  )
    return "light-shadow";
  if (id.includes("critical")) return "critical";
  if (id.includes("debuff-res")) return "defense";
  if (utility.some((u) => id.startsWith(u))) return "utility";
  if (id === "hp-plus-ore" || id === "mp-plus-ore") return "stat";
  return "damage";
}
