/**
 * S1a payload measurements for Strategy Requests.
 *
 * Measures the merged P1 schemas and projection functions against synthetic
 * Another Eden player scenarios: serialized sizes, UTF-8 bytes versus character
 * count, multilingual impact, catalog growth headroom and validation behaviour at
 * the exact limit boundaries.
 *
 * Raw and compressed sizes are reported separately. Compressed figures describe
 * transport only; the database ceilings in `limits.ts` are raw UTF-8 bytes.
 *
 * Run: pnpm measure:payloads
 */
import { limits } from "../../src/features/strategy-requests/limits.ts";
import {
  proposalEnvelopeSchema,
  requestInputSchema,
  snapshotSchema,
} from "../../src/features/strategy-requests/schema.ts";
import {
  maxPublicTeamBytes,
  publicTeamSchema,
} from "../../src/features/team-sharing/projection.ts";
import { projectStrategySnapshot } from "../../src/features/strategy-requests/snapshot.ts";
import {
  ascii,
  catalogFixtures,
  contributionScenarios,
  disclosureCombinations,
  disclosureKey,
  japanese,
  maximalEnvelope,
  maximalSnapshot,
  playerScenarios,
  textStyleKeys,
  textStyles,
  type CatalogFixture,
} from "../../tests/fixtures/strategy-requests-s1a.ts";
import {
  environment,
  measure,
  percentOf,
  table,
  utf8Bytes,
  writeResult,
} from "./lib.ts";

const catalogs = catalogFixtures();
const current = catalogs[0];
const players = playerScenarios(catalogs);

/* ------------------------------------------------- 1. snapshots by scenario */

const snapshots = players.flatMap((player) =>
  disclosureCombinations.map((disclosure) => {
    const snapshot = projectStrategySnapshot(
      player.collection,
      disclosure,
      player.catalog.map,
    );
    const sizes = measure(snapshot);
    return {
      scenario: player.key,
      catalog: player.catalog.key,
      catalogForms: player.catalog.forms.length,
      disclosure: disclosureKey(disclosure),
      forms: snapshot.forms.length,
      ...sizes,
      percentOfLimit: percentOf(sizes.bytes, limits.snapshotBytes),
      bytesPerForm: Number(
        (sizes.bytes / Math.max(1, snapshot.forms.length)).toFixed(2),
      ),
    };
  }),
);

const fullDisclosureSnapshots = snapshots.filter(
  (row) => row.disclosure === "stellar+rarity+points",
);

/** Disclosure is the only lever a player has over snapshot size. */
const disclosureImpact = disclosureCombinations.map((disclosure) => {
  const key = disclosureKey(disclosure);
  const row = snapshots.find(
    (entry) => entry.scenario === "completionist" && entry.disclosure === key,
  )!;
  const full = snapshots.find(
    (entry) =>
      entry.scenario === "completionist" &&
      entry.disclosure === "stellar+rarity+points",
  )!;
  return {
    disclosure: key,
    bytes: row.bytes,
    gzipBytes: row.gzipBytes,
    percentOfFullDisclosure: percentOf(row.bytes, full.bytes),
  };
});

/* ------------------------------------- 2. proposal envelopes by contribution */

const contributions = contributionScenarios(current).map((scenario) => {
  const sizes = measure(scenario.envelope);
  const parsed = proposalEnvelopeSchema.safeParse(scenario.envelope);
  const teamBytes = utf8Bytes((scenario.envelope as { team: unknown }).team);
  const guidance = (
    scenario.envelope as { guidance?: { phases: Array<{ steps: unknown[] }> } }
  ).guidance;
  return {
    scenario: scenario.key,
    valid: parsed.success,
    rejectedBy: parsed.success
      ? ""
      : parsed.error.issues.map((issue) => issue.message).join("; "),
    phases: guidance?.phases.length ?? 0,
    steps:
      guidance?.phases.reduce((n, phase) => n + phase.steps.length, 0) ?? 0,
    ...sizes,
    percentOfLimit: percentOf(sizes.bytes, limits.proposalBytes),
    teamBytes,
    teamPercentOfTeamLimit: percentOf(teamBytes, maxPublicTeamBytes),
  };
});

/* ---------------------------------------------- 3. multilingual text impact */

const textImpact = textStyleKeys.map((style) => {
  const sample = textStyles[style](limits.stepText);
  const bytes = Buffer.byteLength(sample, "utf8");
  const envelope = maximalEnvelope(current, style);
  const envelopeSizes = measure(envelope);
  const parsed = proposalEnvelopeSchema.safeParse(envelope);
  return {
    style,
    codeUnits: sample.length,
    utf8Bytes: bytes,
    bytesPerCodeUnit: Number((bytes / sample.length).toFixed(3)),
    maxEnvelopeBytes: envelopeSizes.bytes,
    maxEnvelopeGzipBytes: envelopeSizes.gzipBytes,
    percentOfEnvelopeLimit: percentOf(
      envelopeSizes.bytes,
      limits.proposalBytes,
    ),
    maxEnvelopeAccepted: parsed.success,
  };
});

/* ------------------------------------- 4. field maxima versus the aggregate */

/** Character budget the per-field limits allow in one envelope. */
const fieldCharBudget = {
  teamName: 120,
  teamPurpose: 120,
  strategyNotes: 4000,
  slotIntents: 6 * 120,
  slotNotes: 6 * 1000,
  sidekickText: 2 * (120 + 120),
  phaseTitles: limits.phases * limits.phaseTitle,
  stepTexts: limits.stepsTotal * limits.stepText,
  videoNotes: limits.videos * limits.videoNote,
};
const totalCharBudget = Object.values(fieldCharBudget).reduce(
  (a, b) => a + b,
  0,
);

const aggregateRisk = {
  totalTextCodeUnitsAllowedByFieldLimits: totalCharBudget,
  worstCaseBytesPerCodeUnit: 3,
  worstCaseTextBytes: totalCharBudget * 3,
  proposalBytesLimit: limits.proposalBytes,
  /** Measured, not derived: the all-Japanese maximum shape. */
  measuredJapaneseMaxEnvelopeBytes: textImpact.find(
    (row) => row.style === "japanese",
  )!.maxEnvelopeBytes,
  measuredAsciiMaxEnvelopeBytes: textImpact.find(
    (row) => row.style === "ascii",
  )!.maxEnvelopeBytes,
  fieldLimitsCanExceedAggregate: textImpact.some(
    (row) => !row.maxEnvelopeAccepted,
  ),
  stylesRejectedAtFieldMaxima: textImpact
    .filter((row) => !row.maxEnvelopeAccepted)
    .map((row) => row.style),
};

/* --------------------------------------------- 5. catalog growth headroom */

const measuredBytesPerForm = fullDisclosureSnapshots.map(
  (row) => row.bytesPerForm,
);
const maxSnapshot = maximalSnapshot();
const maxSnapshotSizes = measure(maxSnapshot);

function completionist(key: string) {
  return fullDisclosureSnapshots.find((row) => row.scenario === key)!;
}

const headroom = {
  currentCatalogForms: current.forms.length,
  snapshotFormCeiling: limits.snapshotForms,
  catalogSchemaFormCeiling: 2500,
  collectionStoreEntryCeiling: 2500,
  /** The catalog multiple at which the 2500-form ceilings start to bind. */
  catalogMultipleWhereFormCeilingBinds: Number(
    (2500 / current.forms.length).toFixed(2),
  ),
  observedBytesPerForm: {
    min: Math.min(...measuredBytesPerForm),
    max: Math.max(...measuredBytesPerForm),
  },
  completionistByCatalog: [
    "completionist",
    "completionist-2x",
    "completionist-5x",
    "snapshot-form-cap",
  ].map((key) => {
    const row = completionist(key);
    return {
      scenario: key,
      forms: row.forms,
      bytes: row.bytes,
      percentOfSnapshotLimit: row.percentOfLimit,
    };
  }),
  /** The largest snapshot the schema itself can accept: 2500 forms, 80-character ids. */
  schemaMaximumSnapshot: {
    forms: limits.snapshotForms,
    bytes: maxSnapshotSizes.bytes,
    gzipBytes: maxSnapshotSizes.gzipBytes,
    percentOfSnapshotLimit: percentOf(
      maxSnapshotSizes.bytes,
      limits.snapshotBytes,
    ),
    accepted: snapshotSchema.safeParse(maxSnapshot).success,
  },
  /** Forms that would fit in 512,000 bytes at the observed real-catalog density. */
  formsFittingInSnapshotBytesAtObservedDensity: Math.floor(
    limits.snapshotBytes / completionist("completionist").bytesPerForm,
  ),
};

/* ----------------------------------------------- 6. request input payloads */

const typicalRequest = {
  title: "Need help clearing the Chapter 94 superboss",
  description: ascii(620, "I have been stuck for two weeks"),
  constraints: ["No Alter characters", "Free-to-play only", "Max 5 stars"],
  videos: [{ id: "dQw4w9WgXcQ", start: 42, note: "My current attempt" }],
  expiresInDays: 30 as const,
  disclosure: { stellar: true, rarity: true, points: true },
  source: "cloud" as const,
};
const maximalRequest = (style: "ascii" | "japanese") => {
  const t = textStyles[style];
  return {
    title: t(limits.title, "title"),
    description: t(limits.description, "description"),
    constraints: Array.from({ length: limits.constraints }, (_, index) =>
      t(limits.constraint, `constraint${index}`),
    ),
    videos: Array.from({ length: limits.videos }, (_, index) => ({
      id: `dQw4w9WgXc${index}`,
      start: limits.videoStart,
      note: t(limits.videoNote, `note${index}`),
    })),
    expiresInDays: 90 as const,
    disclosure: { stellar: true, rarity: true, points: true },
    source: "cloud" as const,
  };
};

const requestInputs = [
  { key: "typical", value: typicalRequest },
  { key: "maximum-ascii", value: maximalRequest("ascii") },
  { key: "maximum-japanese", value: maximalRequest("japanese") },
].map((entry) => {
  const sizes = measure(entry.value);
  return {
    scenario: entry.key,
    accepted: requestInputSchema.safeParse(entry.value).success,
    ...sizes,
    /** `requestInputSchema` checks its payload against `snapshotBytes`, not a request ceiling. */
    percentOfCeilingUsed: percentOf(sizes.bytes, limits.snapshotBytes),
  };
});

/* ------------------------------------------------ 7. boundary verification */

type Boundary = {
  limit: string;
  at: () => unknown;
  over: () => unknown;
  schema: { safeParse: (value: unknown) => { success: boolean } };
};

const team = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  name: "Team",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })),
  sidekicks: { main: null, sub: null },
  ...overrides,
});
const envelope = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  team: team(),
  ...overrides,
});
const phasesOf = (phases: number, stepsPerPhase: number) => ({
  phases: Array.from({ length: phases }, () => ({
    steps: Array.from({ length: stepsPerPhase }, () => ({ text: "x" })),
  })),
});
const snapshotOf = (forms: unknown[]) => ({
  version: 1,
  disclosure: { stellar: true, rarity: true, points: true },
  forms,
});
const formsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    formId: `f${index}`,
    awakened: true,
    rarity: 5,
    points: 255,
  }));
const requestWith = (overrides: Record<string, unknown>) => ({
  ...typicalRequest,
  ...overrides,
});

const boundaries: Boundary[] = [
  {
    limit: "snapshot.forms (2500)",
    at: () => snapshotOf(formsOf(limits.snapshotForms)),
    over: () => snapshotOf(formsOf(limits.snapshotForms + 1)),
    schema: snapshotSchema,
  },
  {
    limit: "snapshot.formId length (80)",
    at: () =>
      snapshotOf([
        {
          formId: `a${"b".repeat(79)}`,
          awakened: null,
          rarity: null,
          points: null,
        },
      ]),
    over: () =>
      snapshotOf([
        {
          formId: `a${"b".repeat(80)}`,
          awakened: null,
          rarity: null,
          points: null,
        },
      ]),
    schema: snapshotSchema,
  },
  {
    limit: "snapshot.points (255)",
    at: () =>
      snapshotOf([{ formId: "a", awakened: null, rarity: null, points: 255 }]),
    over: () =>
      snapshotOf([{ formId: "a", awakened: null, rarity: null, points: 256 }]),
    schema: snapshotSchema,
  },
  {
    limit: "snapshot.rarity (5)",
    at: () =>
      snapshotOf([{ formId: "a", awakened: null, rarity: 5, points: null }]),
    over: () =>
      snapshotOf([{ formId: "a", awakened: null, rarity: 6, points: null }]),
    schema: snapshotSchema,
  },
  {
    limit: "request.title (120)",
    at: () => requestWith({ title: ascii(limits.title) }),
    over: () => requestWith({ title: ascii(limits.title + 1) }),
    schema: requestInputSchema,
  },
  {
    limit: "request.description (2000)",
    at: () => requestWith({ description: ascii(limits.description) }),
    over: () => requestWith({ description: ascii(limits.description + 1) }),
    schema: requestInputSchema,
  },
  {
    limit: "request.constraints (8)",
    at: () =>
      requestWith({
        constraints: Array.from(
          { length: limits.constraints },
          (_, i) => `c${i}`,
        ),
      }),
    over: () =>
      requestWith({
        constraints: Array.from(
          { length: limits.constraints + 1 },
          (_, i) => `c${i}`,
        ),
      }),
    schema: requestInputSchema,
  },
  {
    limit: "request.constraint length (120)",
    at: () => requestWith({ constraints: [ascii(limits.constraint)] }),
    over: () => requestWith({ constraints: [ascii(limits.constraint + 1)] }),
    schema: requestInputSchema,
  },
  {
    limit: "videos (3)",
    at: () =>
      requestWith({
        videos: Array.from({ length: limits.videos }, (_, i) => ({
          id: `dQw4w9WgXc${i}`,
        })),
      }),
    over: () =>
      requestWith({
        videos: Array.from({ length: limits.videos + 1 }, (_, i) => ({
          id: `dQw4w9WgXc${i}`,
        })),
      }),
    schema: requestInputSchema,
  },
  {
    limit: "video.note (200)",
    at: () =>
      requestWith({
        videos: [{ id: "dQw4w9WgXcQ", note: ascii(limits.videoNote) }],
      }),
    over: () =>
      requestWith({
        videos: [{ id: "dQw4w9WgXcQ", note: ascii(limits.videoNote + 1) }],
      }),
    schema: requestInputSchema,
  },
  {
    limit: "video.start (43199)",
    at: () =>
      requestWith({
        videos: [{ id: "dQw4w9WgXcQ", start: limits.videoStart }],
      }),
    over: () =>
      requestWith({
        videos: [{ id: "dQw4w9WgXcQ", start: limits.videoStart + 1 }],
      }),
    schema: requestInputSchema,
  },
  {
    limit: "guidance.phases (6)",
    at: () => envelope({ guidance: phasesOf(limits.phases, 1) }),
    over: () => envelope({ guidance: phasesOf(limits.phases + 1, 1) }),
    schema: proposalEnvelopeSchema,
  },
  {
    limit: "steps per phase (20)",
    at: () => envelope({ guidance: phasesOf(1, limits.stepsPerPhase) }),
    over: () => envelope({ guidance: phasesOf(1, limits.stepsPerPhase + 1) }),
    schema: proposalEnvelopeSchema,
  },
  {
    limit: "steps total (40)",
    at: () => envelope({ guidance: phasesOf(2, limits.stepsTotal / 2) }),
    over: () =>
      envelope({
        guidance: {
          phases: [
            { steps: Array.from({ length: 20 }, () => ({ text: "x" })) },
            { steps: Array.from({ length: 21 }, () => ({ text: "x" })) },
          ],
        },
      }),
    schema: proposalEnvelopeSchema,
  },
  {
    limit: "step.text (400)",
    at: () =>
      envelope({
        guidance: { phases: [{ steps: [{ text: ascii(limits.stepText) }] }] },
      }),
    over: () =>
      envelope({
        guidance: {
          phases: [{ steps: [{ text: ascii(limits.stepText + 1) }] }],
        },
      }),
    schema: proposalEnvelopeSchema,
  },
  {
    limit: "phase.title (60)",
    at: () =>
      envelope({
        guidance: {
          phases: [{ title: ascii(limits.phaseTitle), steps: [{ text: "x" }] }],
        },
      }),
    over: () =>
      envelope({
        guidance: {
          phases: [
            { title: ascii(limits.phaseTitle + 1), steps: [{ text: "x" }] },
          ],
        },
      }),
    schema: proposalEnvelopeSchema,
  },
  {
    limit: "step.turn (99)",
    at: () =>
      envelope({
        guidance: { phases: [{ steps: [{ text: "x", turn: limits.turn }] }] },
      }),
    over: () =>
      envelope({
        guidance: {
          phases: [{ steps: [{ text: "x", turn: limits.turn + 1 }] }],
        },
      }),
    schema: proposalEnvelopeSchema,
  },
  {
    limit: "step.actors (6 unique slots)",
    at: () =>
      envelope({
        guidance: {
          phases: [{ steps: [{ text: "x", actors: [0, 1, 2, 3, 4, 5] }] }],
        },
      }),
    over: () =>
      envelope({
        guidance: {
          phases: [{ steps: [{ text: "x", actors: [0, 1, 2, 3, 4, 5, 5] }] }],
        },
      }),
    schema: proposalEnvelopeSchema,
  },
  {
    limit: "team.strategyNotes (4000)",
    at: () => envelope({ team: team({ strategyNotes: ascii(4000) }) }),
    over: () => envelope({ team: team({ strategyNotes: ascii(4001) }) }),
    schema: proposalEnvelopeSchema,
  },
];

const boundaryResults = boundaries.map((boundary) => {
  const atAccepted = boundary.schema.safeParse(boundary.at()).success;
  const overAccepted = boundary.schema.safeParse(boundary.over()).success;
  return {
    limit: boundary.limit,
    acceptedAtLimit: atAccepted,
    rejectedOverLimit: !overAccepted,
    correct: atAccepted && !overAccepted,
  };
});

/* ------------------------------- 8. aggregate byte boundary, exactly tested */

/**
 * Build an envelope of an exact UTF-8 byte size. Japanese characters inside step
 * texts add two bytes over an ASCII character; trimming `strategyNotes` removes
 * one byte, which gives single-byte granularity.
 */
function envelopeOfBytes(
  catalog: CatalogFixture,
  target: number,
): unknown | null {
  const base = maximalEnvelope(catalog, "ascii") as {
    team: { strategyNotes: string };
    guidance: { phases: Array<{ steps: Array<{ text: string }> }> };
  };
  const baseBytes = utf8Bytes(base);
  if (target < baseBytes - base.team.strategyNotes.length + 1) return null;
  const build = (cjkChars: number, trim: number) => {
    const clone = structuredClone(base);
    let remaining = cjkChars;
    for (const phase of clone.guidance.phases)
      for (const step of phase.steps) {
        if (remaining <= 0) break;
        const take = Math.min(step.text.length, remaining);
        step.text = japanese(take) + step.text.slice(take);
        remaining -= take;
      }
    if (remaining > 0) return null;
    const notes = clone.team.strategyNotes.slice(
      0,
      clone.team.strategyNotes.length - trim,
    );
    // The schema trims before measuring, so never end on whitespace.
    clone.team.strategyNotes = /\s$/.test(notes)
      ? `${notes.slice(0, -1)}x`
      : notes;
    return clone;
  };
  const needed = Math.max(0, target - baseBytes);
  const cjkChars = Math.ceil(needed / 2);
  const grown = build(cjkChars, 0);
  if (grown === null) return null;
  const trim = utf8Bytes(grown) - target;
  if (trim < 0) return null;
  return build(cjkChars, trim);
}

const atLimitEnvelope = envelopeOfBytes(current, limits.proposalBytes);
const overLimitEnvelope = envelopeOfBytes(current, limits.proposalBytes + 1);
const aggregateBoundary = {
  limit: `proposal envelope bytes (${limits.proposalBytes})`,
  bytesAtLimit: atLimitEnvelope === null ? null : utf8Bytes(atLimitEnvelope),
  acceptedAtLimit:
    atLimitEnvelope !== null &&
    proposalEnvelopeSchema.safeParse(atLimitEnvelope).success,
  bytesOverLimit:
    overLimitEnvelope === null ? null : utf8Bytes(overLimitEnvelope),
  rejectedOverLimit:
    overLimitEnvelope !== null &&
    !proposalEnvelopeSchema.safeParse(overLimitEnvelope).success,
};

/** Ceilings that no valid value can reach, so they can never reject anything. */
const maximalTeam = (maximalEnvelope(current, "japanese") as { team: unknown })
  .team;
const unreachableCeilings = [
  {
    ceiling: `snapshotBytes (${limits.snapshotBytes})`,
    largestReachableBytes: maxSnapshotSizes.bytes,
    reachable: maxSnapshotSizes.bytes >= limits.snapshotBytes,
    boundBy: `snapshotForms (${limits.snapshotForms}) with 80-character form ids`,
  },
  {
    ceiling: `maxPublicTeamBytes (${maxPublicTeamBytes})`,
    largestReachableBytes: utf8Bytes(maximalTeam),
    reachable: utf8Bytes(maximalTeam) >= maxPublicTeamBytes,
    boundBy: "PublicTeam per-field text limits at three bytes per code unit",
    acceptedByTeamSchema: publicTeamSchema.safeParse(maximalTeam).success,
  },
  {
    ceiling: `requestInput payload check reuses snapshotBytes (${limits.snapshotBytes})`,
    largestReachableBytes: Math.max(...requestInputs.map((row) => row.bytes)),
    reachable:
      Math.max(...requestInputs.map((row) => row.bytes)) >=
      limits.snapshotBytes,
    boundBy: "request per-field text limits",
  },
];

/* ---------------------------------------------------------------- reporting */

const result = {
  kind: "strategy-requests-s1a-payloads",
  environment: environment(),
  limits,
  maxPublicTeamBytes,
  catalogs: catalogs.map((entry) => ({
    key: entry.key,
    label: entry.label,
    forms: entry.forms.length,
    exceedsCatalogSchemaLimit: entry.exceedsCatalogSchemaLimit,
  })),
  players: players.map((player) => ({
    key: player.key,
    label: player.label,
    narrative: player.narrative,
    catalog: player.catalog.key,
    ownedForms: player.ownedForms,
    recordedPointIdentities: Object.keys(player.collection.points).length,
  })),
  snapshots,
  disclosureImpact,
  contributions,
  textImpact,
  aggregateRisk,
  headroom,
  requestInputs,
  boundaries: boundaryResults,
  aggregateBoundary,
  unreachableCeilings,
};

const path = writeResult(
  "docs/measurements/strategy-requests-s1a/payloads.json",
  result,
);

console.log("# Strategy Requests S1a — payload measurements\n");
console.log(
  `Environment: ${result.environment.node} on ${result.environment.os}, ${result.environment.cpuModel}\n`,
);

console.log(
  "## Snapshots at full disclosure (raw UTF-8 bytes; gzip is transport only)\n",
);
console.log(
  table(
    fullDisclosureSnapshots.map((row) => ({
      scenario: row.scenario,
      forms: row.forms,
      bytes: row.bytes,
      gzip: row.gzipBytes,
      "bytes/form": row.bytesPerForm,
      "% of 512000": row.percentOfLimit,
    })),
  ),
);

console.log("\n## Disclosure impact (completionist, current catalog)\n");
console.log(table(disclosureImpact));

console.log("\n## Proposal envelopes\n");
console.log(
  table(
    contributions.map((row) => ({
      scenario: row.scenario,
      valid: row.valid,
      phases: row.phases,
      steps: row.steps,
      chars: row.chars,
      bytes: row.bytes,
      gzip: row.gzipBytes,
      "% of 49152": row.percentOfLimit,
      rejectedBy: row.rejectedBy,
    })),
  ),
);

console.log("\n## Multilingual impact at the maximum envelope shape\n");
console.log(table(textImpact));

console.log("\n## Catalog growth headroom\n");
console.log(table(headroom.completionistByCatalog));
console.log(
  `\nSchema maximum snapshot: ${headroom.schemaMaximumSnapshot.forms} forms, ` +
    `${headroom.schemaMaximumSnapshot.bytes} bytes ` +
    `(${headroom.schemaMaximumSnapshot.percentOfSnapshotLimit}% of the byte ceiling).`,
);
console.log(
  `Form ceilings start to bind at ${headroom.catalogMultipleWhereFormCeilingBinds}x the current catalog.`,
);

console.log("\n## Request inputs\n");
console.log(table(requestInputs));

console.log("\n## Boundary behaviour\n");
console.log(table(boundaryResults));
console.log(
  `\nAggregate byte boundary: ${JSON.stringify(aggregateBoundary, null, 2)}`,
);

console.log("\n## Ceilings no valid value can reach\n");
console.log(table(unreachableCeilings));

console.log(`\nRaw results written to ${path}`);
