/**
 * S1a synthetic fixtures: realistic Another Eden player scenarios and contributions.
 *
 * Everything here is synthetic and deterministic (seeded PRNG, no wall clock, no
 * randomness, no network). No Production, Neon or real player data is read. The only
 * external input is the committed local demo catalog, `public/data/characters.v1.json`.
 *
 * These fixtures are measurement inputs for `scripts/measurements/*`. They import the
 * merged P1 contracts but do not modify them.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  catalogSchema,
  formSchema,
  type Form,
} from "../../src/features/catalog/schema.ts";
import type { Collection } from "../../src/features/collection/model.ts";
import { limits } from "../../src/features/strategy-requests/limits.ts";

/* ------------------------------------------------------------------ catalog */

const catalogPath = fileURLToPath(
  new URL("../../public/data/characters.v1.json", import.meta.url),
);

/** The committed demo catalog, parsed through the real catalog schema. */
export function loadLocalCatalog() {
  return catalogSchema.parse(JSON.parse(readFileSync(catalogPath, "utf8")));
}

export type CatalogFixture = {
  key: string;
  label: string;
  /** Multiple of the current local catalog. */
  multiplier: number;
  forms: Form[];
  map: ReadonlyMap<string, Form>;
  /** True when the form count exceeds `catalogSchema`'s own 2500-form ceiling. */
  exceedsCatalogSchemaLimit: boolean;
};

/**
 * Grow the local catalog by cloning every form into additional generations.
 * `id`, `identityId` and `sourceId` are suffixed together so identity metadata
 * (alter flag, Light/Shadow alignment) stays internally consistent, and the ids
 * stay within `stableId` (lowercase, dash, at most 80 characters).
 */
export function buildCatalog(
  multiplier: number,
  options: { cap?: number; key?: string; label?: string } = {},
): CatalogFixture {
  const base = loadLocalCatalog().forms;
  const forms: Form[] = [];
  for (let generation = 0; generation < multiplier; generation++) {
    for (const form of base) {
      if (options.cap !== undefined && forms.length >= options.cap) break;
      forms.push(
        generation === 0
          ? form
          : formSchema.parse({
              ...form,
              id: `${form.id}-g${generation}`,
              identityId: `${form.identityId}-g${generation}`,
              sourceId: `${form.sourceId}-g${generation}`,
            }),
      );
    }
  }
  return {
    key: options.key ?? `catalog-${multiplier}x`,
    label: options.label ?? `${multiplier}x the current catalog`,
    multiplier,
    forms,
    map: new Map(forms.map((form) => [form.id, form])),
    exceedsCatalogSchemaLimit: forms.length > 2500,
  };
}

export const catalogFixtures = (): CatalogFixture[] => [
  buildCatalog(1, { key: "catalog-current", label: "current local catalog" }),
  buildCatalog(2, { key: "catalog-2x", label: "2x the current catalog" }),
  buildCatalog(5, { key: "catalog-5x", label: "5x the current catalog" }),
  buildCatalog(8, {
    cap: limits.snapshotForms,
    key: "catalog-form-cap",
    label: `exactly the ${limits.snapshotForms}-form snapshot ceiling`,
  }),
];

/* --------------------------------------------------------------- disclosure */

export type Disclosure = { stellar: boolean; rarity: boolean; points: boolean };

/** All eight combinations of Stellar Awakening, rarity and Light/Shadow disclosure. */
export const disclosureCombinations: Disclosure[] = [false, true].flatMap(
  (stellar) =>
    [false, true].flatMap((rarity) =>
      [false, true].map((points) => ({ stellar, rarity, points })),
    ),
);

export const fullDisclosure: Disclosure = {
  stellar: true,
  rarity: true,
  points: true,
};

export function disclosureKey(disclosure: Disclosure): string {
  return [
    disclosure.stellar ? "stellar" : "-",
    disclosure.rarity ? "rarity" : "-",
    disclosure.points ? "points" : "-",
  ].join("+");
}

/* --------------------------------------------------------- player scenarios */

/** Deterministic PRNG so every run produces byte-identical fixtures. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type PlayerScenario = {
  key: string;
  label: string;
  narrative: string;
  catalog: CatalogFixture;
  /** Progression exactly as the Collection store holds it. */
  collection: Collection;
  ownedForms: number;
};

/**
 * Build a collection over `catalog`. `ownedRatio` is how much of the catalog the
 * player has registered; `recordRatio` is how much of what they own carries extra
 * progression detail, because real players record ownership long before they
 * record Stellar Awakening, rarity and Light/Shadow points.
 */
function buildCollection(
  catalog: CatalogFixture,
  seed: number,
  ownedRatio: number,
  recordRatio: { stellar: number; rarity: number; points: number },
): { collection: Collection; ownedForms: number } {
  const random = mulberry32(seed);
  const collection: Collection = { forms: {}, points: {} };
  let ownedForms = 0;
  for (const form of catalog.forms) {
    if (random() > ownedRatio) continue;
    // `progressSchema` caps both records at 2500 entries.
    if (ownedForms >= 2500) break;
    ownedForms++;
    const rarities = form.rarities ?? [5];
    const rarityPick =
      rarities[
        Math.min(rarities.length - 1, Math.floor(random() * rarities.length))
      ];
    collection.forms[form.id] = {
      owned: true,
      ...(form.stellar === true && random() < recordRatio.stellar
        ? { stellar: random() < 0.7 }
        : {}),
      ...(random() < recordRatio.rarity ? { rarity: rarityPick } : {}),
    };
    if (
      random() < recordRatio.points &&
      Object.keys(collection.points).length < 2500 &&
      collection.points[form.identityId] === undefined
    ) {
      collection.points[form.identityId] = Math.floor(random() * 256);
    }
  }
  return { collection, ownedForms };
}

export function playerScenarios(
  catalogs: CatalogFixture[] = catalogFixtures(),
): PlayerScenario[] {
  const byKey = new Map(catalogs.map((entry) => [entry.key, entry]));
  const current = byKey.get("catalog-current")!;
  const definitions: Array<{
    key: string;
    label: string;
    narrative: string;
    catalog: CatalogFixture;
    seed: number;
    ownedRatio: number;
    recordRatio: { stellar: number; rarity: number; points: number };
  }> = [
    {
      key: "new-player",
      label: "New player",
      narrative:
        "A few weeks in: the starting cast plus early pulls, almost nothing recorded beyond ownership.",
      catalog: current,
      seed: 11,
      ownedRatio: 0.08,
      recordRatio: { stellar: 0.1, rarity: 0.3, points: 0.05 },
    },
    {
      key: "mid-game",
      label: "Mid-game player seeking boss assistance",
      narrative:
        "Mid-game roster, partially recorded; asks for help with a specific fight, so rarity and Light/Shadow points matter.",
      catalog: current,
      seed: 23,
      ownedRatio: 0.35,
      recordRatio: { stellar: 0.5, rarity: 0.75, points: 0.5 },
    },
    {
      key: "experienced",
      label: "Experienced player",
      narrative:
        "Long-running account with a large, well-maintained collection.",
      catalog: current,
      seed: 37,
      ownedRatio: 0.82,
      recordRatio: { stellar: 0.9, rarity: 0.95, points: 0.85 },
    },
    {
      key: "completionist",
      label: "Completionist",
      narrative:
        "Owns every form in the catalog with every field recorded. Worst case for the current catalog.",
      catalog: current,
      seed: 41,
      ownedRatio: 1,
      recordRatio: { stellar: 1, rarity: 1, points: 1 },
    },
    {
      key: "completionist-2x",
      label: "Completionist, 2x catalog",
      narrative: "Every form of a catalog twice the current size.",
      catalog: byKey.get("catalog-2x")!,
      seed: 43,
      ownedRatio: 1,
      recordRatio: { stellar: 1, rarity: 1, points: 1 },
    },
    {
      key: "completionist-5x",
      label: "Completionist, 5x catalog",
      narrative: "Every form of a catalog five times the current size.",
      catalog: byKey.get("catalog-5x")!,
      seed: 47,
      ownedRatio: 1,
      recordRatio: { stellar: 1, rarity: 1, points: 1 },
    },
    {
      key: "snapshot-form-cap",
      label: `Snapshot form ceiling (${limits.snapshotForms} forms)`,
      narrative:
        "Synthetic worst case: a collection sitting exactly on the snapshot form ceiling.",
      catalog: byKey.get("catalog-form-cap")!,
      seed: 53,
      ownedRatio: 1,
      recordRatio: { stellar: 1, rarity: 1, points: 1 },
    },
  ];
  return definitions.map((definition) => {
    const { collection, ownedForms } = buildCollection(
      definition.catalog,
      definition.seed,
      definition.ownedRatio,
      definition.recordRatio,
    );
    return {
      key: definition.key,
      label: definition.label,
      narrative: definition.narrative,
      catalog: definition.catalog,
      collection,
      ownedForms,
    };
  });
}

/**
 * The worst case the snapshot schema itself allows: the maximum number of forms,
 * every id at the 80-character `stableId` ceiling, every disclosed field present.
 * Not reachable from the current catalog; it bounds what the schema accepts.
 */
export function maximalSnapshot(): unknown {
  const pad = (index: number) =>
    `f${String(index).padStart(5, "0")}-${"x".repeat(80 - 7)}`;
  return {
    version: 1,
    disclosure: fullDisclosure,
    forms: Array.from({ length: limits.snapshotForms }, (_, index) => ({
      formId: pad(index),
      awakened: true,
      rarity: 5,
      points: 255,
    })),
  };
}

/* --------------------------------------------------------------- text tools */

/**
 * Trim-safe slicing. `text()` in the P1 schema trims before measuring, so a fixture
 * that ends in whitespace would be shorter after validation than the bytes measured
 * here. Every style ends on a non-space character of the same byte width.
 */
function slice(body: string, length: number): string {
  if (length <= 0) return "";
  const repeated = body.repeat(Math.ceil(length / body.length) + 2);
  let out = repeated.slice(0, length);
  const last = out.charCodeAt(out.length - 1);
  // Never leave a lone high surrogate: `hasInvalidText` rejects it.
  if (last >= 0xd800 && last <= 0xdbff) out = `${out.slice(0, -1)}x`;
  if (/\s$/.test(out)) out = `${out.slice(0, -1)}x`;
  if (/^\s/.test(out)) out = `x${out.slice(1)}`;
  return out;
}

/** Latin text: one UTF-8 byte per UTF-16 code unit. */
export function ascii(length: number, salt = "strategy"): string {
  return slice(`${salt} `, length);
}

/** Japanese (BMP CJK): three UTF-8 bytes per UTF-16 code unit, the worst ratio a length limit allows. */
export function japanese(length: number, salt = ""): string {
  void salt;
  return slice("追憶の彼方へ仲間と共に進む戦術的な解説です", length);
}

/** Spanish with accents: two UTF-8 bytes per code unit for the accented letters. */
export function spanish(length: number, salt = ""): string {
  void salt;
  return slice(
    "Explicación táctica: rotación de héroes y acción conjunta. ",
    length,
  );
}

/** Astral emoji: four UTF-8 bytes but two code units, so two bytes per unit of the limit. */
export function emoji(length: number, salt = ""): string {
  void salt;
  return slice("\u{1F5E1}\u{1F6E1}\u{1F525}\u{1F9ED}", length);
}

/** A realistic multilingual mix: Latin, accented Latin, Japanese and emoji. */
export function multilingual(length: number, salt = ""): string {
  void salt;
  return slice(
    "Phase 1: 前衛を守りつつ Explicación: rotación de acción \u{1F525} Another Force は3ターン目に ",
    length,
  );
}

/**
 * Non-repeating English prose from a shuffled word pool. Repetitive filler
 * compresses far better than real writing, so this style bounds how optimistic
 * the gzip and brotli figures from the other styles are.
 */
export function varied(length: number, salt = "varied"): string {
  const words =
    "opener breaker healer support reserve burst window barrier stagger counter pierce element shade crystal thunder earth water fire wind grasta badge zone valor chant guard revive cleanse haste slow poison sleep charm stance rotation threshold overflow sequence trigger cadence pattern reversal pressure tempo anchor pivot relay surge drain bloom spike echo".split(
      " ",
    );
  let seed = 0;
  for (const character of salt)
    seed = (seed * 31 + character.charCodeAt(0)) | 0;
  const random = mulberry32(seed || 7);
  let out = "";
  while (out.length < length + 24)
    out += `${words[Math.floor(random() * words.length)]} `;
  return slice(out, length);
}

/* --------------------------------------------------- JSON escaping styles */

/*
 * The limits count UTF-16 code units but `checkPayload` counts the UTF-8 bytes of
 * the *serialized* JSON, so escaping matters as much as encoding. These styles
 * exist to verify a proposed ceiling, not to describe anything a player writes.
 * They are deliberately kept out of `textStyleKeys` so the original payload
 * measurements stay reproducible byte for byte.
 */

/** Every character is a quotation mark: `"` serializes as `\"`, two bytes per code unit. */
export function quoteHeavy(length: number, salt = ""): string {
  void salt;
  return slice('"', length);
}

/** Every character is a backslash: `\` serializes as `\\`, two bytes per code unit. */
export function backslashHeavy(length: number, salt = ""): string {
  void salt;
  return slice("\\", length);
}

/**
 * A C0 control character that P1 permits. `\u0001` is not whitespace, so it
 * survives `trim()`, is not NUL, and serializes as the six-byte escape `\u0001`.
 * This is the true worst case for bytes per code unit, not CJK.
 */
export function controlHeavy(length: number, salt = ""): string {
  void salt;
  return slice("\u0001", length);
}

/** A plausible worst-realistic mix: CJK, emoji, quotes, backslashes and newlines. */
export function escapedMix(length: number, salt = ""): string {
  void salt;
  return slice('前衛 "quoted" C:\\path\\to 🔥 と\nそして ', length);
}

export const textStyles = {
  ascii,
  varied,
  spanish,
  japanese,
  emoji,
  multilingual,
  quoteHeavy,
  backslashHeavy,
  controlHeavy,
  escapedMix,
} as const;
export type TextStyle = keyof typeof textStyles;

/** The six styles the original payload measurements iterate. Do not reorder. */
export const textStyleKeys = [
  "ascii",
  "varied",
  "spanish",
  "japanese",
  "emoji",
  "multilingual",
] as const;

/** Serialization worst cases, used only by the ceiling verification. */
export const escapeStyleKeys = [
  "quoteHeavy",
  "backslashHeavy",
  "controlHeavy",
  "escapedMix",
] as const;

/* --------------------------------------------------- contribution scenarios */

export type ContributionScenario = {
  key: string;
  label: string;
  narrative: string;
  envelope: unknown;
};

function slot(formId: string | null, intent?: string, notes?: string) {
  return {
    ...(intent ? { intent } : {}),
    assignment:
      formId === null ? null : { formId, ...(notes ? { notes } : {}) },
  };
}

function pickForms(catalog: CatalogFixture, count: number): string[] {
  const random = mulberry32(97);
  const ids = catalog.forms.map((form) => form.id);
  const picked: string[] = [];
  while (picked.length < count && picked.length < ids.length) {
    const candidate = ids[Math.floor(random() * ids.length)];
    if (!picked.includes(candidate)) picked.push(candidate);
  }
  return picked;
}

/**
 * The largest envelope the per-field limits allow, rendered in one text style.
 * Every optional field is present and every length limit is saturated.
 */
export function maximalEnvelope(
  catalog: CatalogFixture,
  style: TextStyle,
): unknown {
  const t = textStyles[style];
  const ids = pickForms(catalog, 6);
  // 6 phases and 40 total steps: 20 is the per-phase ceiling, so spread 7/7/7/7/6/6.
  const perPhase = [7, 7, 7, 7, 6, 6];
  return {
    version: 1,
    team: {
      version: 1,
      name: t(120, "name"),
      purpose: t(120, "purpose"),
      strategyNotes: t(4000, "notes"),
      slots: ids.map((formId, index) =>
        slot(formId, t(120, `intent${index}`), t(1000, `note${index}`)),
      ),
      sidekicks: {
        main: {
          kind: "user-defined",
          name: t(120, "main"),
          style: t(120, "mainstyle"),
        },
        sub: {
          kind: "user-defined",
          name: t(120, "sub"),
          style: t(120, "substyle"),
        },
      },
    },
    guidance: {
      phases: perPhase.map((steps, phase) => ({
        title: t(limits.phaseTitle, `phase${phase}`),
        steps: Array.from({ length: steps }, (_, step) => ({
          text: t(limits.stepText, `step${phase}${step}`),
          turn: limits.turn,
          actors: [0, 1, 2, 3, 4, 5],
          anotherForce: true,
        })),
      })),
    },
    videos: Array.from({ length: limits.videos }, (_, index) => ({
      id: `dQw4w9WgXc${index}`,
      start: limits.videoStart,
      note: t(limits.videoNote, `video${index}`),
    })),
  };
}

export function contributionScenarios(
  catalog: CatalogFixture,
): ContributionScenario[] {
  const ids = pickForms(catalog, 6);
  const quickTeam = {
    version: 1,
    name: "Anti-boss opener for chapter 94",
    purpose: "Boss assistance",
    strategyNotes:
      "Lead with the Water opener, hold Another Force until the second break, then finish with the Shadow pair.",
    slots: [
      slot(ids[0], "Opener"),
      slot(ids[1], "Breaker"),
      slot(ids[2], "Healer"),
      slot(ids[3], "Reserve"),
      slot(ids[4]),
      slot(null),
    ],
    sidekicks: {
      main: { kind: "catalog", formId: ids[5] },
      sub: null,
    },
  };
  const detailedTeam = {
    version: 1,
    name: "Full six-phase clear",
    purpose: "Boss assistance",
    strategyNotes: ascii(1200, "Detailed plan"),
    slots: ids.map((formId, index) =>
      slot(
        formId,
        ["Opener", "Breaker", "Healer", "Support", "Reserve", "Reserve"][index],
        index < 3 ? ascii(220, `Slot note ${index}`) : undefined,
      ),
    ),
    sidekicks: {
      main: { kind: "catalog", formId: ids[0] },
      sub: { kind: "user-defined", name: "Fishing buddy", style: "Support" },
    },
  };
  const detailedPhases = [
    { title: "Opening", steps: 5 },
    { title: "First break", steps: 6 },
    { title: "Add phase", steps: 5 },
    { title: "Second break", steps: 6 },
    { title: "Burst window", steps: 5 },
    { title: "Finish", steps: 5 },
  ];
  const detailedGuidance = {
    phases: detailedPhases.map((phase, phaseIndex) => ({
      title: phase.title,
      steps: Array.from({ length: phase.steps }, (_, step) => ({
        text: ascii(160 + ((phaseIndex * 7 + step * 13) % 180), "Act"),
        // Turn labels repeat and need not be monotonic; order is the array order.
        turn: phaseIndex * 3 + Math.floor(step / 2) + 1,
        // Several actors act in one combat step.
        actors: step % 3 === 0 ? [0, 1] : step % 3 === 1 ? [2, 3, 4] : [5],
        ...(phaseIndex === 4 && step === 0 ? { anotherForce: true } : {}),
      })),
    })),
  };
  const multilingualGuidance = {
    phases: detailedGuidance.phases.map((phase) => ({
      title: multilingual(20),
      steps: phase.steps.map((step) => ({
        ...step,
        text: multilingual(step.text.length),
      })),
    })),
  };
  const multilingualTeam = {
    ...detailedTeam,
    name: multilingual(60),
    purpose: multilingual(40),
    strategyNotes: multilingual(1200),
    slots: detailedTeam.slots.map((entry) => ({
      ...(entry.intent ? { intent: multilingual(40) } : {}),
      assignment:
        entry.assignment === null
          ? null
          : {
              formId: entry.assignment.formId,
              ...("notes" in entry.assignment && entry.assignment.notes
                ? { notes: multilingual(220) }
                : {}),
            },
    })),
  };
  return [
    {
      key: "quick",
      label: "Quick team recommendation",
      narrative:
        "The fast path: a team, a short explanation, one Main Sidekick, no phases, no videos.",
      envelope: { version: 1, team: quickTeam },
    },
    {
      key: "typical",
      label: "Typical contribution",
      narrative:
        "Team, Main and Sub Sidekicks, two short phases and one YouTube reference.",
      envelope: {
        version: 1,
        team: detailedTeam,
        guidance: { phases: detailedGuidance.phases.slice(0, 2) },
        videos: [
          { id: "dQw4w9WgXcQ", start: 95, note: "Full clear reference run" },
        ],
      },
    },
    {
      key: "detailed",
      label: "Detailed multi-phase strategy",
      narrative:
        "Six phases, 32 steps, multiple actors per step, an Another Force instruction and three videos.",
      envelope: {
        version: 1,
        team: detailedTeam,
        guidance: detailedGuidance,
        videos: [
          { id: "dQw4w9WgXcQ", start: 95, note: "Full clear reference run" },
          { id: "oHg5SJYRHA0", note: "Break timing explained" },
          { id: "9bZkp7q19f0", start: 3600 },
        ],
      },
    },
    {
      key: "detailed-multilingual",
      label: "Detailed multi-phase strategy, multilingual",
      narrative:
        "The same contribution written in a Japanese, Spanish and emoji mix, as real players write them.",
      envelope: {
        version: 1,
        team: multilingualTeam,
        guidance: multilingualGuidance,
        videos: [
          { id: "dQw4w9WgXcQ", start: 95, note: multilingual(120) },
          { id: "oHg5SJYRHA0", note: multilingual(80) },
        ],
      },
    },
    ...textStyleKeys.map((style) => ({
      key: `maximum-${style}`,
      label: `Every field at its limit (${style})`,
      narrative:
        "Every optional field present and every per-field length limit saturated.",
      envelope: maximalEnvelope(catalog, style),
    })),
  ];
}
