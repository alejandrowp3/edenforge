import type { EquipmentCatalog } from "../catalog/equipment";
import type { BuildField } from "./build";

export type PickDomain = "grastas" | "weapons" | "armor" | "ores" | "badges";
export const domainOf: Partial<Record<BuildField, PickDomain>> = {
  grastas: "grastas",
  special: "grastas",
  ores: "ores",
  badges: "badges",
  weapon: "weapons",
  armor: "armor",
};

export type Entry = {
  id: string;
  name: string;
  detail: string;
  /** Weapon or armor type, for filtering to what a character can equip. */
  type?: string;
  /** Grasta category (attack, life, support, special, vc), for the special slot and the regular slots. */
  category?: string;
  /** The character forms a Grasta is tied to (a Valor Chant Grasta names its owner). */
  forms?: string[];
  released?: boolean;
};

export function describe(
  catalog: EquipmentCatalog,
  domain: PickDomain,
): Entry[] {
  if (domain === "weapons")
    return catalog.weapons.map((w) => ({
      id: w.id,
      type: w.weaponType,
      name: w.name,
      released: w.released,
      detail: [
        w.weaponType,
        w.atk === undefined ? undefined : `ATK ${w.atk}`,
        w.matk === undefined ? undefined : `MATK ${w.matk}`,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  if (domain === "armor")
    return catalog.armor.map((a) => ({
      id: a.id,
      type: a.armorType,
      name: a.name,
      released: a.released,
      detail: [
        a.armorType,
        a.def === undefined ? undefined : `DEF ${a.def}`,
        a.mdef === undefined ? undefined : `MDEF ${a.mdef}`,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  if (domain === "badges")
    return catalog.badges.map((b) => ({
      id: b.id,
      name: b.name,
      category: b.category,
      released: b.released,
      detail: b.effect ?? "The wiki does not list its value yet.",
    }));
  if (domain === "ores")
    return catalog.ores.map((o) => ({
      id: o.id,
      name: o.name,
      released: o.released,
      detail: o.effect ?? "",
    }));
  return catalog.grastas.map((g) => ({
    id: g.id,
    name: g.name,
    category: g.category,
    forms: g.restrictions?.forms,
    released: g.released,
    detail: [
      g.category,
      g.tier === undefined ? undefined : `Tier ${g.tier}`,
      g.stats
        ?.map((s) => `${s.stat} ${s.value}${s.unit === "percent" ? "%" : ""}`)
        .join(", "),
    ]
      .filter(Boolean)
      .join(" · "),
  }));
}

/** Entries a character can equip. An item whose type the catalog does not state stays listed rather than vanish. */
export function equippableBy(
  entries: Entry[],
  type: string | undefined,
): Entry[] {
  return type
    ? entries.filter((entry) => !entry.type || entry.type === type)
    : entries;
}

/** A slot that needs Light or Shadow points stays locked until the recorded points reach the threshold. */
export function slotLocked(need: number, points: number | undefined): boolean {
  return need > 0 && (points === undefined || points < need);
}

const specialCategories = ["vc", "special"];

/** What the regular Grasta slots offer: everything except the Valor Chant and special Grastas that go in the special slot. */
export function regularGrastas(entries: Entry[]): Entry[] {
  return entries.filter(
    (entry) => !specialCategories.includes(entry.category ?? ""),
  );
}

/**
 * What the special slot offers: the character's own Valor Chant Grasta first, then every generic special Grasta.
 * Another character's Valor Chant Grasta is left out, since it is tied to its owner.
 */
export function specialGrastas(
  entries: Entry[],
  formId: string | undefined,
): Entry[] {
  const own = entries.filter(
    (entry) =>
      entry.category === "vc" && !!formId && !!entry.forms?.includes(formId),
  );
  const generic = entries.filter((entry) => entry.category === "special");
  return [...own, ...generic];
}

/** Dormant Ore is the plain upgrade, so it leads the list; the rest keep the catalog order. */
export function oresFirst(entries: Entry[]): Entry[] {
  return [
    ...entries.filter((entry) => entry.id === "dormant-ore"),
    ...entries.filter((entry) => entry.id !== "dormant-ore"),
  ];
}

export const badgeFilters = [
  { value: "stat", label: "Stats" },
  { value: "skill", label: "Skill" },
  { value: "ore", label: "Like an ore" },
  { value: "exp-git", label: "EXP / Git" },
  { value: "resist", label: "Status resist" },
  { value: "element-resist", label: "Element resist" },
  { value: "other", label: "Others" },
] as const;
