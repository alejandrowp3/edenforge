// What each non-numeric badge effect says, in our own words. Summarized from the wiki's Badgelist; its wording is not
// copied. Keyed by badge ID. A plain stat line (such as "PWR +30, SPD +30") needs no entry. A badge missing here is
// imported without an effect and flagged in the import report. Reported, not verified in the game client.

export const badgeEffects: Record<string, string> = {
  "coach-ruvi-level-5-pwr-plus-40-type-attack-plus-10-hp-plus-1":
    "PWR +40 and +10% Type Attack. In the Arena, HP +1000 while held.",
  "coach-ruvi-level-4-pwr-plus-35-hp-plus-500-in-arena-when-hel":
    "PWR +35. In the Arena, HP +500 while held.",
  "coach-ruvi-level-3-pwr-plus-30-hp-plus-400-in-arena-when-hel":
    "PWR +30. In the Arena, HP +400 while held.",
  "coach-ruvi-level-2-pwr-plus-25-hp-plus-300-in-arena-when-hel":
    "PWR +25. In the Arena, HP +300 while held.",
  "coach-ruvi-level-1-pwr-plus-20-hp-plus-200-in-arena-when-hel":
    "PWR +20. In the Arena, HP +200 while held.",
  "enku-jizai-pwr-plus-30-obtain-hit-rattle":
    "PWR +30 and teaches the skill Hit Rattle.",
  "terapower-pwr-plus-30-continual-mp-regen-fixed-plus-35-mp":
    "PWR +30 and continuous regeneration of 35 MP.",
  "hero-s-medal-pwr-plus-30-testament-transfer-buff-debuffs":
    "PWR +30. Buffs and debuffs pass to the character who takes over (Testament).",
  "refuse-the-apex-order-awakened-zone-dmg-plus-5-pwr-plus-30":
    "PWR +30 and +5% damage inside an Awakened Zone.",
  "acute-drill-critical-rate-plus-70-and-weak-point-damage-plus":
    "+70% critical rate and +30% weak point damage. Does not stack with itself.",
  "edax-absorb-1-of-inflicted-dmg-and-spd-plus-20":
    "Absorbs 1% of the damage dealt. SPD +20.",
  "beginning-blow-inflicted-damage-plus-15-mp-consumption-plus":
    "+15% damage and +50% MP cost, plus one preemptive attack per battle.",
  "sharpened-blade-damage-increased-according-to-turns-passed":
    "Damage rises as turns pass.",
  "galaxy-hp-plus-1-000-and-af-combo-rate-increases":
    "HP +1,000 and a higher Another Force combo rate.",
  "eternal-tree-hp-plus-500-obtain-deploy-awaken":
    "HP +500 and teaches the skill Deploy: Awaken.",
  "opening-day-restore-af-hp-mp-10-after-victory":
    "Restores 10% of AF, HP and MP after a battle is won.",
  "inventor-king-fire-type-attack-plus-base-on-light-shadow":
    "Fire attack damage rises with Light or Shadow points.",
  "storm-king-s-af-combo-rate-plus-critical-strength-up":
    "A higher Another Force combo rate and stronger critical hits.",
  "misteel-damage-taken-down-according-to-turns-passed":
    "Damage taken falls as turns pass.",
  "glass-chance-to-inflict-break-on-attack":
    "A chance to inflict Break with an attack.",
  "steely-resolve-hp-plus-800-hold-ground-1-time-at-max-hp":
    "HP +800, and grants Hold Ground once at full HP.",
  "surging-gales-pwr-plus-25-preemptive-move-once-in-battle-sim":
    "PWR +25 and one preemptive move per battle, like the Falcon Grasta.",
  "dark-dragon-spd-plus-30-continual-mp-regen":
    "SPD +30 and continuous MP regeneration.",
  "determination-damage-plus-30-per-defeated-ally":
    "+30% damage for each ally that has been defeated.",
  "light-alliance-damage-plus-per-light-ally-max-plus-15-for-6":
    "Damage rises for each Light ally in the party, up to +15% with six.",
  "shadow-alliance-damage-plus-per-shadow-ally-max-plus-15-for":
    "Damage rises for each Shadow ally in the party, up to +15% with six.",
  "light-shadow-mp-plus-mp-plus-based-on-l-s-pts-30-150":
    "MP rises with Light or Shadow points, from 30 to 150.",
  "light-shadow-hp-plus-hp-plus-based-on-l-s-pts-60-300":
    "HP rises with Light or Shadow points, from 60 to 300.",
  "dragonbond-hp-plus-500-continual-regen":
    "HP +500 and continuous HP regeneration.",
  "winged-one-pwr-plus-30-af-combo-rate-plus":
    "PWR +30 and a higher Another Force combo rate.",
  "wyrmkiller-critical-damage-and-magic-critical-damage-plus-15":
    "+15% critical and magic critical damage in a special environment.",
  "thrill-of-victory-restore-mp-by-10-after-victory":
    "Restores 10% of MP after a battle is won.",
  "pain-damage-plus-20-when-target-has-pain-status":
    "+20% damage against a target that has Pain.",
  "last-stand-damage-plus-per-enemy-similar-effect-to-last-stan":
    "Damage rises with the number of enemies, like Last Stand Ore.",
  "weak-point-weak-point-damage-plus-30-similar-effect-to-weak":
    "+30% weak point damage, like the Weak Point Strike Grasta and Insult-to-Injury Ore.",
  "falcon-preemptive-move-once-in-battle-similiar-effect-to-fal":
    "One preemptive move per battle, like the Falcon Grasta.",
  "testament-transfer-buffs-debuffs-on-switching":
    "Buffs and debuffs pass to the replacement when the wearer switches out.",
  "vitality-damage-plus-20-when-hp-max": "+20% damage while HP is full.",
  "bullseye-damage-plus-50-outside-af-similar-to-bull-s-eye-ore":
    "+50% damage outside Another Force, like Bull's Eye Ore.",
  "grand-sage-600-hp-120mp-plus": "HP -600 and MP +120.",
  "enhanced-combo-rate-af-combo-rate-plus-1-per-hit-per-target":
    "+1% Another Force combo rate per hit per target, like Combo Rate Enhance Ore.",
  "mp-recovery-mp-restore-plus-50-when-in-reserve":
    "+50% MP restored while in reserve.",
  "all-attack-damage-plus-15-mp-consumption-plus-50-similar-eff":
    "+15% damage and +50% MP cost, like Rose-with-Thorns Ore.",
  "enemy-encounter-minus-reduces-enemy-encounter-rate-3-max-sim":
    "Fewer random encounters, up to three at once, like Enemy Encounters- Ore.",
  "enemy-encounter-plus-increases-enemy-encounter-rate-3-max-si":
    "More random encounters, up to three at once, like Enemy Encounters+ Ore.",
  "cornered-when-hp-under-50-damage-plus-15":
    "+15% damage while HP is below 50%.",
  "nine-lives-when-max-hp-give-hold-ground-once-similar-effect":
    "Grants Hold Ground once at full HP, like Nine Lives Ore.",
  "pain-enhance-damage-plus-50-when-pain-on-self-similar-effect":
    "+50% damage while the wearer has Pain, like Pain Enhance Ore.",
  "restore-skill-restore-skill-effects-plus-15-similar-effect-t":
    "+15% effect on restoring skills, like Improve Restore Skill Ore.",
  "confusion-bind-resistance-confusion-bind-resistance-plus-30":
    "+30% resistance to Confusion and Bind.",
  "freeze-resistance-immune-to-frozen": "Immune to Frozen.",
  "pain-resistance-immune-to-pain": "Immune to Pain.",
  "darkness-resistance-immune-to-darkness": "Immune to Darkness.",
  "confusion-resistance-immune-to-confusion": "Immune to Confusion.",
  "stone-resistance-immune-to-stone": "Immune to Stone.",
  "rage-resistance-immune-to-rage": "Immune to Rage.",
  "bind-resistance-immune-to-bind": "Immune to Bind.",
  "sleep-resistance-immune-to-sleep": "Immune to Sleep.",
  "stun-resistance-immune-to-stun": "Immune to Stun.",
  "shade-curse-stats-plus-25-except-hp-mp-hp-15":
    "All stats +25 except HP and MP, and HP -15%.",
};
