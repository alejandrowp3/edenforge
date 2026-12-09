/**
 * S1a closure: verification of the proposed proposal-envelope ceiling.
 *
 * The accepted decision raises the *application* ceiling from 49,152 to 98,304
 * bytes with every product-visible field limit unchanged. This script verifies that
 * ceiling against the cases a length limit cannot see: CJK, emoji, mixed-language
 * text, JSON escaping (quotation marks, backslashes) and the C0 control characters
 * P1 currently permits.
 *
 * It also separates three different "sizes" that are routinely confused:
 *
 *   1. compact JSON UTF-8 bytes  — what `checkPayload` measures today;
 *   2. PostgreSQL `jsonb` text   — what `octet_length(column::text)` would measure,
 *                                  modelled here, larger because jsonb_out writes
 *                                  `": "` and `", "` separators;
 *   3. stored `jsonb` binary     — what `pg_column_size` measures, estimated only.
 *
 * (2) and (3) are models. They are not a substitute for measuring a real database,
 * which is P2/S1b work; this script never connects to one.
 *
 * Run: pnpm measure:ceiling
 */
import { limits } from "../../src/features/strategy-requests/limits.ts";
import { proposalEnvelopeSchema } from "../../src/features/strategy-requests/schema.ts";
import {
  catalogFixtures,
  contributionScenarios,
  escapeStyleKeys,
  japanese,
  maximalEnvelope,
  maximalSnapshot,
  textStyleKeys,
  type CatalogFixture,
} from "../../tests/fixtures/strategy-requests-s1a.ts";
import {
  environment,
  percentOf,
  table,
  utf8Bytes,
  writeResult,
} from "./lib.ts";

/** The decision under verification, and the storage ceiling recommended with it. */
const proposed = {
  currentApplicationBytes: limits.proposalBytes,
  proposedApplicationBytes: 98_304,
  recommendedStorageBytes: 131_072,
};

const catalogs = catalogFixtures();
const current = catalogs[0];
const allStyles = [...textStyleKeys, ...escapeStyleKeys];

/* ------------------------------------- PostgreSQL jsonb text representation */

/** `escape_json` in PostgreSQL: quotes, backslash, the five short escapes, then \u00xx. */
function escapePostgres(value: string): string {
  let out = '"';
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (character === '"') out += '\\"';
    else if (character === "\\") out += "\\\\";
    else if (code === 8) out += "\\b";
    else if (code === 12) out += "\\f";
    else if (code === 10) out += "\\n";
    else if (code === 13) out += "\\r";
    else if (code === 9) out += "\\t";
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += character;
  }
  return `${out}"`;
}

/** jsonb orders object keys by byte length first, then bytewise. */
function compareKeys(a: string, b: string): number {
  const aBytes = Buffer.from(a, "utf8");
  const bBytes = Buffer.from(b, "utf8");
  return aBytes.length !== bBytes.length
    ? aBytes.length - bBytes.length
    : Buffer.compare(aBytes, bBytes);
}

/**
 * The text `jsonb_out` would produce. Modelled, not measured: it must be confirmed
 * against a real server in P2 before any column check depends on it.
 */
function jsonbText(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return escapePostgres(value);
  if (Array.isArray(value))
    return `[${value.map((item) => jsonbText(item)).join(", ")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => compareKeys(a, b));
    return `{${entries
      .map(([key, item]) => `${escapePostgres(key)}: ${jsonbText(item)}`)
      .join(", ")}}`;
  }
  return "null";
}

const jsonbTextBytes = (value: unknown) =>
  Buffer.byteLength(jsonbText(value), "utf8");

/**
 * Rough `pg_column_size` before TOAST compression: a 4-byte container header, a
 * 4-byte JEntry per key and per value, and the *unescaped* UTF-8 bytes of every
 * string. Strings are stored decoded, so escape-heavy payloads shrink on disk.
 * Estimate only; P2 must measure `pg_column_size` directly.
 */
function estimateJsonbBinaryBytes(value: unknown): number {
  let bytes = 4;
  const walk = (node: unknown) => {
    if (node === null || typeof node === "boolean") bytes += 4;
    else if (typeof node === "number") bytes += 4 + 8;
    else if (typeof node === "string")
      bytes += 4 + Buffer.byteLength(node, "utf8");
    else if (Array.isArray(node)) {
      bytes += 4;
      for (const item of node) walk(item);
    } else if (typeof node === "object") {
      bytes += 4;
      for (const [key, item] of Object.entries(
        node as Record<string, unknown>,
      )) {
        if (item === undefined) continue;
        bytes += 4 + Buffer.byteLength(key, "utf8");
        walk(item);
      }
    }
  };
  walk(value);
  return bytes;
}

/* ------------------------------ which control characters does P1 permit? */

const envelopeWithStepText = (text: string) => ({
  version: 1,
  team: {
    version: 1,
    name: "Team",
    slots: Array.from({ length: 6 }, () => ({ assignment: null })),
    sidekicks: { main: null, sub: null },
  },
  guidance: { phases: [{ steps: [{ text }] }] },
});

const controlCharacters = Array.from({ length: 0x21 }, (_, code) => code)
  .concat(0x7f)
  .map((code) => {
    const character = String.fromCharCode(code);
    // Non-whitespace ends, so `trim()` cannot empty the field and hide the result.
    const text = `x${character.repeat(398)}x`;
    const accepted = proposalEnvelopeSchema.safeParse(
      envelopeWithStepText(text),
    ).success;
    const serialized = JSON.stringify(character);
    return {
      code: `U+${code.toString(16).padStart(4, "0").toUpperCase()}`,
      accepted,
      serializedAs: serialized.slice(1, -1),
      jsonBytesPerCodeUnit: Buffer.byteLength(serialized, "utf8") - 2,
    };
  });

const permitted = controlCharacters.filter((row) => row.accepted);
const worstControl = permitted.reduce(
  (worst, row) =>
    row.jsonBytesPerCodeUnit > worst.jsonBytesPerCodeUnit ? row : worst,
  permitted[0],
);

/* ----------------------------------------- envelopes at the field maxima */

const styleRows = allStyles.map((style) => {
  const envelope = maximalEnvelope(current, style);
  const compact = utf8Bytes(envelope);
  const text = jsonbTextBytes(envelope);
  return {
    style,
    compactBytes: compact,
    jsonbTextBytes: text,
    jsonbTextOverhead: text - compact,
    estimatedBinaryBytes: estimateJsonbBinaryBytes(envelope),
    acceptedAtCurrent: compact <= proposed.currentApplicationBytes,
    acceptedAtProposed: compact <= proposed.proposedApplicationBytes,
    jsonbTextWithinStorage: text <= proposed.recommendedStorageBytes,
    percentOfProposed: percentOf(compact, proposed.proposedApplicationBytes),
    percentOfStorage: percentOf(text, proposed.recommendedStorageBytes),
  };
});

/** Minimal text, maximal structure: the worst case for jsonb separator overhead. */
function structureHeavyEnvelope(catalog: CatalogFixture): unknown {
  const ids = catalog.forms.slice(0, 6).map((form) => form.id);
  const perPhase = [7, 7, 7, 7, 6, 6];
  return {
    version: 1,
    team: {
      version: 1,
      name: "n",
      purpose: "p",
      strategyNotes: "s",
      slots: ids.map((formId) => ({
        intent: "i",
        assignment: { formId, notes: "n" },
      })),
      sidekicks: {
        main: { kind: "user-defined", name: "m", style: "s" },
        sub: { kind: "user-defined", name: "s", style: "t" },
      },
    },
    guidance: {
      phases: perPhase.map((steps) => ({
        title: "t",
        steps: Array.from({ length: steps }, () => ({
          text: "x",
          turn: limits.turn,
          actors: [0, 1, 2, 3, 4, 5],
          anotherForce: true,
        })),
      })),
    },
    videos: Array.from({ length: limits.videos }, (_, index) => ({
      id: `dQw4w9WgXc${index}`,
      start: limits.videoStart,
      note: "v",
    })),
  };
}

/**
 * An envelope of an exact compact byte size: Japanese characters in the step texts
 * add two bytes each, and trimming `strategyNotes` removes one, which gives
 * single-byte granularity.
 */
function envelopeOfBytes(
  catalog: CatalogFixture,
  target: number,
): unknown | null {
  const base = maximalEnvelope(catalog, "ascii") as {
    team: { strategyNotes: string };
    guidance: { phases: Array<{ steps: Array<{ text: string }> }> };
  };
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
    clone.team.strategyNotes = /\s$/.test(notes)
      ? `${notes.slice(0, -1)}x`
      : notes;
    return clone;
  };
  const grown = build(Math.ceil(Math.max(0, target - utf8Bytes(base)) / 2), 0);
  if (grown === null) return null;
  const trim = utf8Bytes(grown) - target;
  if (trim < 0) return null;
  return build(Math.ceil(Math.max(0, target - utf8Bytes(base)) / 2), trim);
}

const structureHeavy = structureHeavyEnvelope(current);
/**
 * The largest envelope reachable without control characters is the all-Japanese
 * maximum shape, so an exact-byte envelope can only be built below it. This probes
 * whether the proposed ceiling is reachable at all by natural-language text.
 */
const atProposedCeiling = envelopeOfBytes(
  current,
  proposed.proposedApplicationBytes,
);

const expansion = [
  {
    case: "field maxima, Japanese",
    envelope: maximalEnvelope(current, "japanese"),
  },
  {
    case: "field maxima, control characters",
    envelope: maximalEnvelope(current, "controlHeavy"),
  },
  { case: "minimal text, maximal structure", envelope: structureHeavy },
  {
    case: "realistic detailed contribution",
    envelope: contributionScenarios(current).find(
      (scenario) => scenario.key === "detailed",
    )!.envelope,
  },
  ...(atProposedCeiling === null
    ? []
    : [
        {
          case: `exactly ${proposed.proposedApplicationBytes} compact bytes`,
          envelope: atProposedCeiling,
        },
      ]),
].map((entry) => {
  const compact = utf8Bytes(entry.envelope);
  const text = jsonbTextBytes(entry.envelope);
  return {
    case: entry.case,
    compactBytes: compact,
    jsonbTextBytes: text,
    textRatio: Number((text / compact).toFixed(4)),
    estimatedBinaryBytes: estimateJsonbBinaryBytes(entry.envelope),
    binaryRatio: Number(
      (estimateJsonbBinaryBytes(entry.envelope) / compact).toFixed(4),
    ),
  };
});

/**
 * The jsonb text overhead is separator bytes, so it is bounded by the *structure*
 * the schema allows, not by the payload size. A ratio would be misleading; the
 * absolute maximum is what a storage ceiling has to budget for.
 */
const maximumJsonbTextOverheadBytes = Math.max(
  ...expansion.map((row) => row.jsonbTextBytes - row.compactBytes),
  ...styleRows.map((row) => row.jsonbTextOverhead),
);
const storageBytesNeeded =
  proposed.proposedApplicationBytes + maximumJsonbTextOverheadBytes;

/* ------------------------------------------------------------- verdicts */

const verdicts = {
  proposedCeilingCoversNaturalLanguage: styleRows
    .filter((row) => textStyleKeys.includes(row.style as never))
    .every((row) => row.acceptedAtProposed),
  proposedCeilingCoversQuotesAndBackslashes: styleRows
    .filter(
      (row) => row.style === "quoteHeavy" || row.style === "backslashHeavy",
    )
    .every((row) => row.acceptedAtProposed),
  proposedCeilingCoversPermittedControlCharacters: styleRows.find(
    (row) => row.style === "controlHeavy",
  )!.acceptedAtProposed,
  stylesStillRejectedAtProposedCeiling: styleRows
    .filter((row) => !row.acceptedAtProposed)
    .map((row) => ({ style: row.style, compactBytes: row.compactBytes })),
  worstPermittedControlCharacter: worstControl,
  /** Natural-language text cannot reach the proposed ceiling at all. */
  largestNaturalLanguageEnvelopeBytes: Math.max(
    ...styleRows
      .filter((row) => textStyleKeys.includes(row.style as never))
      .map((row) => row.compactBytes),
  ),
  largestControlCharacterEnvelopeBytes: styleRows.find(
    (row) => row.style === "controlHeavy",
  )!.compactBytes,
  proposedCeilingReachableByNaturalLanguage: atProposedCeiling !== null,
  maximumJsonbTextOverheadBytes,
  jsonbTextBytesNeededForProposedCeiling: storageBytesNeeded,
  storageCeilingCoversProposedApplicationCeiling:
    storageBytesNeeded <= proposed.recommendedStorageBytes,
  storageHeadroomBytes: proposed.recommendedStorageBytes - storageBytesNeeded,
};

/* --------------------------------------------------------------- output */

const result = {
  kind: "strategy-requests-s1a-ceiling-verification",
  environment: environment(),
  proposed,
  models: {
    jsonbText:
      'Modelled from jsonb_out: keys ordered by byte length then bytewise, `": "` and `", "` separators, PostgreSQL escape_json rules. Not verified against a server.',
    jsonbBinary:
      "Rough pg_column_size before TOAST compression: 4-byte header, 4 bytes per key and per value, unescaped UTF-8 string bytes. Estimate only.",
  },
  controlCharacters,
  styleRows,
  expansion,
  verdicts,
  snapshotReference: {
    largestSchemaValidSnapshotCompactBytes: utf8Bytes(maximalSnapshot()),
    largestSchemaValidSnapshotJsonbTextBytes: jsonbTextBytes(maximalSnapshot()),
    snapshotBytesLimit: limits.snapshotBytes,
  },
};

const path = writeResult(
  "docs/measurements/strategy-requests-s1a/ceiling-verification.json",
  result,
);

console.log("# Strategy Requests S1a — proposal ceiling verification\n");
console.log(
  `Current ${proposed.currentApplicationBytes} -> proposed ${proposed.proposedApplicationBytes} application bytes; ` +
    `recommended storage ceiling ${proposed.recommendedStorageBytes}.\n`,
);

console.log("## Envelopes at the field maxima\n");
console.log(
  table(
    styleRows.map((row) => ({
      style: row.style,
      compact: row.compactBytes,
      "jsonb text": row.jsonbTextBytes,
      "binary est.": row.estimatedBinaryBytes,
      "ok at 49152": row.acceptedAtCurrent,
      "ok at 98304": row.acceptedAtProposed,
      "text <= 131072": row.jsonbTextWithinStorage,
    })),
  ),
);

console.log("\n## Control characters P1 permits in proposal text\n");
console.log(
  table(
    controlCharacters.map((row) => ({
      code: row.code,
      accepted: row.accepted,
      "json bytes/unit": row.jsonBytesPerCodeUnit,
    })),
  ),
);
console.log(
  `\n${permitted.length} of ${controlCharacters.length} control characters are accepted; ` +
    `the worst is ${worstControl.code} at ${worstControl.jsonBytesPerCodeUnit} bytes per code unit.`,
);

console.log("\n## Compact JSON versus jsonb text and stored binary\n");
console.log(table(expansion));

console.log("\n## Verdicts\n");
console.log(JSON.stringify(verdicts, null, 2));
console.log(`\nRaw results written to ${path}`);
