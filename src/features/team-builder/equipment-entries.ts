import type { EquipmentCatalog } from "../catalog/equipment";
import type { BuildField } from "./build";
import { fold, searchTerms } from "./roster-search.ts";

/** How many of each the game's Change Equipment screen has room for. */
export const slotCounts = { armor: 1, badges: 2, grastas: 4 } as const;

export type PickDomain = "grastas" | "weapons" | "armor" | "ores" | "badges";
export const domainOf: Record<BuildField, PickDomain> = {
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
  /** The stat a weapon or armor is chosen for, then the other one. Absent when the catalog has no numbers for it. */
  power?: readonly [number, number];
  released?: boolean;
};

const powerOf = (main: number | undefined, other: number | undefined) =>
  main === undefined ? undefined : ([main, other ?? 0] as const);

export function describe(
  catalog: EquipmentCatalog,
  domain: PickDomain,
): Entry[] {
  if (domain === "weapons")
    return catalog.weapons.map((w) => {
      // A staff is held for its magic attack, every other weapon for its attack.
      const magic = w.weaponType === "staff";
      const stats = [
        w.atk === undefined ? undefined : `ATK ${w.atk}`,
        w.matk === undefined ? undefined : `MATK ${w.matk}`,
      ];
      return {
        id: w.id,
        type: w.weaponType,
        name: w.name,
        released: w.released,
        power: magic ? powerOf(w.matk, w.atk) : powerOf(w.atk, w.matk),
        detail: [w.weaponType, ...(magic ? stats.reverse() : stats)]
          .filter(Boolean)
          .join(" · "),
      };
    });
  if (domain === "armor")
    return catalog.armor.map((a) => ({
      id: a.id,
      type: a.armorType,
      name: a.name,
      released: a.released,
      power: powerOf(a.def, a.mdef),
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
      g.awakened ? "Awakened" : undefined,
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

/** Highest main stat first, then the other stat, then the catalog order. Items without numbers go last. */
export function strongestFirst(entries: Entry[]): Entry[] {
  const none = [-1, -1] as const;
  return [...entries].sort((a, b) => {
    const [main, other] = a.power ?? none;
    const [bMain, bOther] = b.power ?? none;
    return bMain - main || bOther - other;
  });
}

/**
 * A slot that needs Light or Shadow points opens only when the recorded points reach them, as in the game. Points that
 * are not recorded do not show that the character reaches them, so the slot stays locked.
 */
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

export type Kind = { value: string; label: string };
export type Section = Kind & { entries: Entry[] };

/** The Grasta categories a list is split into. The last two only show when the player asks for them. */
export const grastaKinds: readonly Kind[] = [
  { value: "attack", label: "Attack" },
  { value: "life", label: "Life" },
  { value: "support", label: "Support" },
  { value: "vc", label: "Valor Chant" },
  { value: "special", label: "Special" },
];

/** Entries under their category, in the order of `kinds`. One without a known category goes under Others. */
export function byKind(entries: Entry[], kinds: readonly Kind[]): Section[] {
  const known = new Set(kinds.map((kind) => kind.value));
  const kindOf = (entry: Entry) =>
    entry.category && known.has(entry.category) ? entry.category : "other";
  return (known.has("other") ? kinds : [...kinds, others])
    .map((kind) => ({
      ...kind,
      entries: entries.filter((entry) => kindOf(entry) === kind.value),
    }))
    .filter((section) => section.entries.length > 0);
}

/** Without spaces, so "pwr + 30" finds "PWR +30". */
const compact = (text: string) => fold(text).replace(/\s+/g, "");

/**
 * What a search for a value, like "PWR +30", finds in a detail: just that, or that among more. The spaces do not count,
 * nor does a plus sign the search left out. Words alone are no value: a type is all the detail an item without numbers
 * has, and closing the spaces of a sentence makes words that are not there ("in the" has "int").
 */
function valueSearch(query: string) {
  const plain = (text: string) =>
    query.includes("+") ? compact(text) : compact(text).replaceAll("+", "");
  const value = /\d/.test(query) ? plain(query) : undefined;
  return (detail: string): "only" | "part" | undefined => {
    if (!value) return undefined;
    const text = plain(detail);
    return text === value ? "only" : text.includes(value) ? "part" : undefined;
  };
}

/**
 * The sections a search leaves. Every word must be in the name, the stats, the effect or the category. An item with
 * exactly that name leads its section, then the ones that do exactly that and no more, the ones with every word in the
 * name, and the ones that say it in one piece ("PWR +30") rather than in scattered words ("PWR +20", "+30%"). The
 * section with the best match leads the list, so the first entry is what Enter should take.
 */
export function searchSections(sections: Section[], query: string): Section[] {
  const terms = searchTerms(query);
  if (!terms.length) return sections;
  const whole = terms.join(" ");
  const valueOf = valueSearch(query);
  const ranks = 5;
  const rankOf = (entry: Entry, { label }: Section) => {
    const name = fold(entry.name);
    if (name === whole) return 0;
    const value = valueOf(entry.detail);
    if (value === "only") return 1;
    if (terms.every((term) => name.includes(term))) return 2;
    if (value) return 3;
    const all = `${name} ${fold(`${entry.detail} ${label}`)}`;
    return terms.every((term) => all.includes(term)) ? 4 : ranks;
  };
  const found = sections.flatMap((section) => {
    const ranked: Entry[][] = Array.from({ length: ranks }, () => []);
    for (const entry of section.entries)
      ranked[rankOf(entry, section)]?.push(entry);
    const best = ranked.findIndex((entries) => entries.length > 0);
    return best < 0
      ? []
      : [{ best, section: { ...section, entries: ranked.flat() } }];
  });
  return found.sort((a, b) => a.best - b.best).map(({ section }) => section);
}

/**
 * The item a search asks for while the list does not show it: the one with exactly that name or that value or, when
 * the list is empty, the first match. Enter must take nothing else in its place.
 */
export function missingFrom(
  shown: Section[],
  all: Entry[],
  query: string,
): Entry | undefined {
  const whole = searchTerms(query).join(" ");
  if (!whole) return undefined;
  const valueOf = valueSearch(query);
  const asked = (entry: Entry) =>
    fold(entry.name) === whole || valueOf(entry.detail) === "only";
  const first = shown[0]?.entries[0];
  if (first && asked(first)) return undefined;
  const best = searchSections(
    [{ value: "", label: "", entries: all }],
    query,
  )[0]?.entries[0];
  return best && (!first || asked(best)) ? best : undefined;
}

const others: Kind = { value: "other", label: "Others" };

export const badgeKinds: readonly Kind[] = [
  { value: "stat", label: "Stats" },
  { value: "skill", label: "Skill" },
  { value: "ore", label: "Like an ore" },
  { value: "exp-git", label: "EXP / Git" },
  { value: "resist", label: "Status resist" },
  { value: "element-resist", label: "Element resist" },
  others,
];
