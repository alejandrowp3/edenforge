/**
 * Targeted checks for F25-3: the proposal payload ceilings and the text rules
 * that make them reachable only by real writing.
 *
 * Three different numbers describe one payload, and the reconciliation only
 * holds if each is measured in its own unit:
 *   - the application ceiling, UTF-8 bytes of the compact JSON (98,304),
 *   - the column check, octet_length(content::text), the jsonb text form
 *     (131,072), which adds separators and is never shorter,
 *   - the recovery validator, compact JSON again, sized to the column check so
 *     restore cannot refuse a row the database accepted.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { limits } from "../src/features/strategy-requests/limits.ts";
import {
  proposalEnvelopeSchema,
  requestInputSchema,
} from "../src/features/strategy-requests/schema.ts";
import { hasInvalidText } from "../src/features/strategy-requests/text.ts";
import { publicTeamSchema } from "../src/features/team-sharing/projection.ts";
import { strategyRows } from "../src/server/db/strategy-recovery-data.ts";
import { compactBytes, jsonbTextBytes } from "./fixtures/postgres-json.ts";
import {
  buildCatalog,
  japanese,
  maximalEnvelope,
  textStyleKeys,
} from "./fixtures/strategy-requests-s1a.ts";

const applicationBytes = 98_304;
const databaseBytes = 131_072;

const team = {
  version: 1,
  name: "Team",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })),
  sidekicks: { main: null, sub: null },
};
const envelope = (text: string) => ({
  version: 1,
  team,
  guidance: { phases: [{ steps: [{ text }] }] },
});
const catalog = buildCatalog(1, { key: "catalog-current" });

test("the reconciled ceilings are the decided values, in their own units", () => {
  assert.equal(limits.proposalBytes, applicationBytes);
  assert.equal(limits.requestBytes, 32_768);
  assert.equal(limits.snapshotBytes, 512_000);
  // Every product-visible field limit is untouched by the reconciliation.
  assert.deepEqual(
    {
      title: limits.title,
      description: limits.description,
      constraints: limits.constraints,
      constraint: limits.constraint,
      videos: limits.videos,
      videoNote: limits.videoNote,
      phases: limits.phases,
      phaseTitle: limits.phaseTitle,
      stepsPerPhase: limits.stepsPerPhase,
      stepsTotal: limits.stepsTotal,
      stepText: limits.stepText,
      actors: limits.actors,
      turn: limits.turn,
      snapshotForms: limits.snapshotForms,
    },
    {
      title: 120,
      description: 2000,
      constraints: 8,
      constraint: 120,
      videos: 3,
      videoNote: 200,
      phases: 6,
      phaseTitle: 60,
      stepsPerPhase: 20,
      stepsTotal: 40,
      stepText: 400,
      actors: 6,
      turn: 99,
      snapshotForms: 2500,
    },
  );
});

test("every C0 control and DEL is refused except tab and line feed", () => {
  const allowed = new Set([9, 10]);
  for (let code = 0; code <= 0x1f; code++) {
    const character = String.fromCharCode(code);
    assert.equal(
      hasInvalidText(`before${character}after`),
      !allowed.has(code),
      `U+${code.toString(16).padStart(4, "0")}`,
    );
  }
  assert.equal(hasInvalidText("before\u007fafter"), true);
  assert.equal(hasInvalidText("before\u0085after"), false);
});

test("tab, line feed and Windows CRLF survive a round trip unchanged", () => {
  const written = "First line\r\nSecond line\tindented\nThird line";
  assert.equal(hasInvalidText(written), false);
  const parsed = proposalEnvelopeSchema.parse(envelope(written));
  assert.equal(parsed.guidance?.phases[0].steps[0].text, written);
});

test("a carriage return that does not begin a CRLF pair is refused", () => {
  assert.equal(hasInvalidText("one\rtwo"), true);
  assert.equal(hasInvalidText("trailing\r"), true);
  assert.equal(hasInvalidText("one\r\ntwo"), false);
  assert.equal(
    proposalEnvelopeSchema.safeParse(envelope("one\rtwo")).success,
    false,
  );
});

test("short invalid text is refused on its own, not because of payload size", () => {
  const small = envelope("ok\u0001");
  assert.ok(compactBytes(small) < limits.proposalBytes / 100);
  const parsed = proposalEnvelopeSchema.safeParse(small);
  assert.equal(parsed.success, false);
  const messages = parsed.error?.issues.map((issue) => issue.message) ?? [];
  assert.ok(
    messages.some((message) => message.includes("Invalid text encoding")),
    `rejected as invalid text: ${messages.join(" | ")}`,
  );
  assert.ok(
    !messages.some((message) => message.includes("Payload too large")),
    "not rejected as oversized",
  );
});

test("the maximum shape in any natural language fits the application ceiling", () => {
  for (const style of textStyleKeys) {
    const shape = maximalEnvelope(catalog, style);
    const bytes = compactBytes(shape);
    assert.ok(
      bytes <= limits.proposalBytes,
      `${style} measured ${bytes} against ${limits.proposalBytes}`,
    );
    assert.equal(proposalEnvelopeSchema.safeParse(shape).success, true, style);
  }
});

test("the aggregate ceiling and the field limits both still bite", () => {
  const overhead = compactBytes(envelope(""));
  // One ASCII character of step text costs one byte, so the length that lands
  // exactly on the ceiling is arithmetic, not search.
  const exact = envelope("x".repeat(limits.proposalBytes - overhead));
  assert.equal(compactBytes(exact), limits.proposalBytes);
  assert.equal(proposalEnvelopeSchema.safeParse(exact).success, false);
  const text = "x".repeat(limits.stepText);
  const steps = Array.from({ length: limits.stepsPerPhase }, () => ({ text }));
  const wide = {
    version: 1,
    team,
    guidance: {
      phases: Array.from({ length: limits.phases }, () => ({ steps })),
    },
  };
  assert.equal(proposalEnvelopeSchema.safeParse(wide).success, false);
});

test("the largest acceptable envelope still fits the column check", () => {
  const overheads = textStyleKeys.map((style) => {
    const shape = maximalEnvelope(catalog, style);
    const stored = jsonbTextBytes(shape);
    assert.ok(
      stored <= databaseBytes,
      `${style} stores ${stored} against ${databaseBytes}`,
    );
    return stored - compactBytes(shape);
  });
  // The decision rests on the overhead being a structural constant, not a ratio:
  // the application ceiling plus the worst overhead must clear the column check.
  const worst = Math.max(...overheads);
  assert.ok(Math.min(...overheads) > 0, "jsonb text is never shorter");
  assert.ok(worst < 1024, `overhead ${worst} is structural`);
  assert.ok(limits.proposalBytes + worst <= databaseBytes);
});

test("the largest valid request input stays far below its own ceiling", () => {
  const input = {
    title: japanese(limits.title, "title"),
    description: japanese(limits.description, "description"),
    constraints: Array.from({ length: limits.constraints }, (_, i) =>
      japanese(limits.constraint, `constraint-${i}`),
    ),
    videos: Array.from({ length: limits.videos }, (_, i) => ({
      id: `abcdefghij${i}`,
      start: limits.videoStart,
      note: japanese(limits.videoNote, `note-${i}`),
    })),
    expiresInDays: 90 as const,
    disclosure: { stellar: true, rarity: true, points: true },
    source: "cloud" as const,
  };
  assert.equal(requestInputSchema.safeParse(input).success, true);
  const bytes = compactBytes(input);
  assert.ok(bytes < limits.requestBytes / 2, `measured ${bytes}`);
});

test("request columns stay inside the checks migration 0013 puts on them", () => {
  const constraints = Array.from({ length: limits.constraints }, (_, i) =>
    japanese(limits.constraint, `constraint-${i}`),
  );
  const videos = Array.from({ length: limits.videos }, (_, i) => ({
    id: `abcdefghij${i}`,
    start: limits.videoStart,
    note: japanese(limits.videoNote, `note-${i}`),
  }));
  const history = Array.from({ length: 32 }, (_, i) => ({
    version: i + 1,
    at: "2026-12-09T00:00:00.000Z",
    forms: limits.snapshotForms,
    disclosure: { stellar: true, rarity: true, points: true },
  }));
  assert.ok(jsonbTextBytes(constraints) <= 4096);
  assert.ok(jsonbTextBytes(videos) <= 4096);
  assert.ok(jsonbTextBytes(history) <= 16_384);
});

test("the recovery validator accepts every content the column check permits", () => {
  const row = (content: Record<string, unknown>) => ({
    id: "01938f00-0000-7000-8000-000000000001",
    request_id: "01938f00-0000-7000-8000-000000000002",
    contributor_id: "contributor",
    alias: "Alias",
    content,
    snapshot_version: 1,
    revision: 1,
    state: "active" as const,
    hidden: false,
    requester_seen_revision: 0,
    requester_saved_at: null,
    requester_saved_revision: null,
    created_at: "2026-12-09T00:00:00.000Z",
    updated_at: "2026-12-09T00:00:00.000Z",
  });
  const proposals = strategyRows.shape.strategy_proposals;
  // Compact JSON can never exceed the jsonb text the column check measured, so a
  // validator sized to the column check cannot refuse a stored row.
  const filler = (bytes: number) => ({
    version: 1,
    note: "x".repeat(bytes - compactBytes({ version: 1, note: "" })),
  });
  const atCeiling = filler(databaseBytes);
  assert.equal(compactBytes(atCeiling), databaseBytes);
  assert.equal(proposals.safeParse([row(atCeiling)]).success, true);
  const beyond = filler(databaseBytes + 1);
  assert.equal(compactBytes(beyond), databaseBytes + 1);
  assert.equal(proposals.safeParse([row(beyond)]).success, false);
});

test("PublicTeam v1 validation is untouched by the stricter proposal text", () => {
  assert.equal(publicTeamSchema.safeParse(team).success, true);
  assert.equal(
    publicTeamSchema.safeParse({ ...team, name: "Team\u0001" }).success,
    true,
  );
  assert.equal(
    publicTeamSchema.safeParse({ ...team, name: "Team\u0000" }).success,
    false,
  );
});
