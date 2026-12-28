import { badgeSchema, type Badge } from "../src/features/catalog/equipment.ts";

// Badges the wiki's list names without their value ("PWR +?"), with the value the owner reports from their own game.
// They stay `reported`. An import that brings the same badge with its value takes precedence.

const observedOn = "2026-12-17";
const url = "https://anothereden.wiki/w/Badgelist";

/** Each badge goes before the one named, so a list of the same stat still runs from the highest value down. */
export const ownerBadges: { before: string; badge: Badge }[] = [
  {
    before: "pwr-pwr-plus-25",
    badge: badgeSchema.parse({
      id: "pwr-pwr-plus-30",
      name: "PWR",
      verification: "reported",
      evidence: [
        {
          kind: "community",
          url,
          observedOn,
          note: "The owner reported this value from their game on 2026-12-28. The page lists PWR badges without a value (PWR +?).",
        },
      ],
      category: "stat",
      effect: "PWR +30",
    }),
  },
];

/** The imported badges with the owner's added in their place. */
export function withOwnerBadges(badges: readonly Badge[]): Badge[] {
  const all = [...badges];
  for (const { before, badge } of ownerBadges) {
    if (all.some((entry) => entry.id === badge.id)) continue;
    const at = all.findIndex((entry) => entry.id === before);
    all.splice(at < 0 ? all.length : at, 0, badge);
  }
  return all;
}
