// What each ore does, in our own words. Summarized from the wiki's ore pages by the owner's team; the wiki's own wording
// is not copied. Keyed by ore ID. An ore missing here is imported without an effect and flagged in the import report.
// Reported, not verified in the game client.

const stance = (name: string) => `+10% damage while in the ${name} stance.`;
const powerOfFate = (element: string) =>
  `Raises ${element} attack damage by 5% plus Light or Shadow points ÷ 25 percent, up to 15%.`;

export const oreEffects: Record<string, string> = {
  "af-after-victory-ore":
    "Refills 5% of the Another Force gauge after a battle is won.",
  "agony-ore": "+6% damage against enemies afflicted with Pain.",
  "awaken-zone-enh-ore": "+15% damage inside an Awakened Zone.",
  "bind-enhance-ore": "+50% damage while the wearer is bound. Does not stack.",
  "biting-shade-ore": stance("Biting Shade"),
  "bull-s-eye-ore": "+50% damage outside Another Force. Does not stack.",
  "cloud-cover-ore": "Makes escaping from a battle more likely.",
  "combo-rate-enhance-ore":
    "+1% Another Force combo rate per hit per target, except the extra attacks of Lunatic - Charge. Stacks with other ores.",
  "critical-rate-ore": "+15% critical rate.",
  "crystalline-ore": stance("Crystalline"),
  "dazzling-slash-ore": stance("Dazzling Slash"),
  "dmg-plus-when-max-hp-ore": "+6% damage while HP is full.",
  "dormant-ore":
    "The plain upgrade ore. Its effect varies, so no fixed effect is listed.",
  "enemy-encounters-minus-ore":
    "Fewer random encounters. Stacks up to three times.",
  "enemy-encounters-plus-ore":
    "More random encounters. Stacks up to three times.",
  "hp-plus-ore": "+300 HP.",
  "improve-restore-skill-ore": "+20% effect on restoring skills.",
  "individual-exp-plus-ore":
    "+10% EXP for the wearer, +20% on the Self Improvement Grasta.",
  "insult-to-injury-ore":
    "+10% damage against an enemy's weak point type. Does not stack.",
  "last-stand-ore":
    "+30% damage for each enemy beyond the first, when facing two or more. Does not stack.",
  "light-shadow-end-plus-ore":
    "Raises END with Light or Shadow points: 8 + points ÷ 12 (points − 1 above 120), up to 29.",
  "light-shadow-hp-plus-ore":
    "Raises HP with Light or Shadow points: 200 + points × 2, up to 710.",
  "light-shadow-int-plus-ore":
    "Raises INT with Light or Shadow points: 5 + (points − 1) ÷ 19, up to 18.",
  "light-shadow-lck-plus-ore":
    "Raises LCK with Light or Shadow points: 8 + points ÷ 12 (points − 1 above 120), up to 29.",
  "light-shadow-mp-plus-ore":
    "Raises MP with Light or Shadow points: 20 + points ÷ 5, up to 71.",
  "light-shadow-pwr-plus-ore":
    "Raises PWR with Light or Shadow points: 5 + (points − 1) ÷ 19, up to 18.",
  "light-shadow-spd-plus-ore":
    "Raises SPD with Light or Shadow points: 5 + (points − 1) ÷ 19, up to 18.",
  "light-shadow-spr-plus-ore":
    "Raises SPR with Light or Shadow points: 8 + points ÷ 12 (points − 1 above 120), up to 29.",
  "low-hp-damage-plus-ore": "+10% damage while HP is 80% or lower.",
  "magic-critical-rate-ore": "+15% magic critical rate.",
  "magic-fates-ore": stance("Magic Fates"),
  "mp-plus-ore": "+30 MP.",
  "nine-lives-ore": "At full HP, grants Hold Ground once.",
  "occasional-int-minus-ore":
    "50% chance to lower the target's INT by 25% for 3 turns.",
  "occasional-pwr-minus-ore":
    "50% chance to lower the target's PWR by 25% for 3 turns.",
  "occasional-spd-minus-ore":
    "50% chance to lower the target's SPD by 25% for 3 turns.",
  "pain-enhance-ore": "+50% damage while the wearer has Pain. Does not stack.",
  "phys-mag-debuff-res-ore": "+20% resistance to physical and magical debuffs.",
  "piercing-flash-ore": stance("Piercing Flash"),
  "poison-enhance-ore":
    "+50% damage while the wearer is poisoned. Does not stack.",
  "power-of-fate-crystal-ore": powerOfFate("Crystal"),
  "power-of-fate-earth-ore": powerOfFate("Earth"),
  "power-of-fate-fire-ore": powerOfFate("Fire"),
  "power-of-fate-shade-ore": powerOfFate("Shade"),
  "power-of-fate-thunder-ore": powerOfFate("Thunder"),
  "power-of-fate-water-ore": powerOfFate("Water"),
  "power-of-fate-wind-ore": powerOfFate("Wind"),
  "rage-enhance-ore": "+50% damage while the wearer has Rage. Does not stack.",
  "raging-fire-ore": stance("Raging Fire"),
  "resonant-power-light-ore":
    "Damage rises with each Light ally in the party, up to 12%.",
  "resonant-power-shadow-ore":
    "Damage rises with each Shadow ally in the party, up to 12%.",
  "roaring-bash-ore": stance("Roaring Bash"),
  "rose-with-thorns-ore": "+15% damage, but MP cost rises 50%. Does not stack.",
  "sacred-water-ore": stance("Sacred Water"),
  "thundering-ore": stance("Thundering"),
  "torn-earth-ore": stance("Torn Earth"),
  "toxic-breaker-ore": "+6% damage against poisoned enemies.",
  "type-debuff-res-ore": "+20% resistance to type debuffs.",
  "unstoppable-growth-ore":
    "Damage rises 1% per turn that has passed, up to 15 turns.",
  "wind-king-ore": stance("Wind King"),
};
