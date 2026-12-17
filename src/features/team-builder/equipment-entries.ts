import type { EquipmentCatalog } from "../catalog/equipment";
import type { BuildField } from "./build";

export type PickDomain = "grastas" | "weapons" | "armor";
export const domainOf: Partial<Record<BuildField, PickDomain>> = {
  grastas: "grastas",
  weapon: "weapons",
  armor: "armor",
};

export type Entry = {
  id: string;
  name: string;
  detail: string;
  /** Weapon or armor type, for filtering to what a character can equip. */
  type?: string;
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
  return catalog.grastas.map((g) => ({
    id: g.id,
    name: g.name,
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
