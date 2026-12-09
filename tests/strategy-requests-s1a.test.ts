/**
 * Guards the S1a measurement fixtures and the findings that depend on them.
 *
 * These are data-integrity and regression checks, not a second copy of the P1
 * contract tests: the fixtures must stay deterministic and valid, and the two
 * measured defects (field maxima exceeding the aggregate envelope ceiling, and
 * ceilings no valid value can reach) must stay visible until the limits change.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { limits } from "../src/features/strategy-requests/limits.ts";
import {
  proposalEnvelopeSchema,
  snapshotSchema,
} from "../src/features/strategy-requests/schema.ts";
import {
  maxPublicTeamBytes,
  publicTeamSchema,
} from "../src/features/team-sharing/projection.ts";
import { projectStrategySnapshot } from "../src/features/strategy-requests/snapshot.ts";
import {
  catalogFixtures,
  contributionScenarios,
  disclosureCombinations,
  disclosureKey,
  maximalEnvelope,
  maximalSnapshot,
  playerScenarios,
  textStyleKeys,
} from "./fixtures/strategy-requests-s1a.ts";

const catalogs = catalogFixtures();
const current = catalogs[0];
const bytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value), "utf8");

test("fixtures are deterministic, so a measurement run is reproducible", () => {
  const first = playerScenarios(catalogFixtures()).map(
    (player) => player.collection,
  );
  const second = playerScenarios(catalogFixtures()).map(
    (player) => player.collection,
  );
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(
    JSON.stringify(contributionScenarios(catalogs[0])),
    JSON.stringify(contributionScenarios(catalogFixtures()[0])),
  );
});

test("every player scenario projects to a valid snapshot under all eight disclosures", () => {
  const scenarios = playerScenarios(catalogs);
  assert.equal(disclosureCombinations.length, 8);
  for (const player of scenarios) {
    for (const disclosure of disclosureCombinations) {
      const snapshot = projectStrategySnapshot(
        player.collection,
        disclosure,
        player.catalog.map,
      );
      assert.equal(
        snapshotSchema.safeParse(snapshot).success,
        true,
        `${player.key} ${disclosureKey(disclosure)}`,
      );
      assert.equal(snapshot.forms.length, player.ownedForms);
      for (const form of snapshot.forms) {
        if (!disclosure.stellar) assert.equal(form.awakened, null);
        if (!disclosure.rarity) assert.equal(form.rarity, null);
        if (!disclosure.points) assert.equal(form.points, null);
      }
    }
  }
});

test("the catalog growth fixtures stay inside the snapshot form ceiling", () => {
  for (const catalog of catalogs)
    assert.ok(catalog.forms.length <= limits.snapshotForms, catalog.key);
  const capped = catalogs.find((entry) => entry.key === "catalog-form-cap")!;
  assert.equal(capped.forms.length, limits.snapshotForms);
  assert.equal(snapshotSchema.safeParse(maximalSnapshot()).success, true);
});

test("realistic contributions are valid at any ceiling", () => {
  const scenarios = contributionScenarios(current);
  for (const key of ["quick", "typical", "detailed", "detailed-multilingual"]) {
    const scenario = scenarios.find((entry) => entry.key === key)!;
    assert.equal(
      proposalEnvelopeSchema.safeParse(scenario.envelope).success,
      true,
      key,
    );
  }
  assert.equal(textStyleKeys.length, 6);
});

/**
 * The measured byte size of each maximum shape is a stable fact; whether the schema
 * accepts it is a consequence of `limits.proposalBytes`. Asserting the size and
 * deriving the verdict keeps this test meaningful on both sides of the ceiling
 * change: when `proposalBytes` becomes 98,304 the CJK and emoji cases turn into
 * acceptance cases here without the test being rewritten.
 */
const maximumShapeBytes: Record<string, number> = {
  ascii: 31_866,
  varied: 31_866,
  spanish: 34_277,
  multilingual: 43_775,
  escapedMix: 48_528,
  emoji: 60_266,
  quoteHeavy: 60_266,
  backslashHeavy: 60_266,
  japanese: 88_666,
  controlHeavy: 173_866,
};

/**
 * `controlHeavy` is the one shape whose verdict no longer follows its size. P2
 * narrowed `hasInvalidText` (F25-3), so it is refused as invalid text whatever
 * the ceiling is; its measured size stays here as the evidence for that change.
 */
const refusedAsInvalidText = new Set(["controlHeavy"]);

test("every maximum shape keeps its measured size, and the schema's verdict follows the ceiling", () => {
  for (const [style, expected] of Object.entries(maximumShapeBytes)) {
    const envelope = maximalEnvelope(current, style as never);
    assert.equal(bytes(envelope), expected, style);
    assert.equal(
      proposalEnvelopeSchema.safeParse(envelope).success,
      expected <= limits.proposalBytes && !refusedAsInvalidText.has(style),
      `${style} at proposalBytes=${limits.proposalBytes}`,
    );
  }
});

test("the ceiling accepted for S1a covers natural language but not control-character stuffing", () => {
  const acceptedCeiling = 98_304;
  const naturalLanguage = [
    "ascii",
    "varied",
    "spanish",
    "japanese",
    "emoji",
    "multilingual",
    "quoteHeavy",
    "backslashHeavy",
    "escapedMix",
  ] as const;
  for (const style of naturalLanguage)
    assert.ok(
      maximumShapeBytes[style] <= acceptedCeiling,
      `${style} must fit the accepted ceiling`,
    );
  // P1 permitted C0 control characters other than NUL, each costing six JSON
  // bytes, and no ceiling the plan contemplates covers that worst case. P2
  // closed the route at validation instead of raising the ceiling to meet it.
  assert.ok(maximumShapeBytes.controlHeavy > acceptedCeiling);
  assert.ok(maximumShapeBytes.controlHeavy > 131_072);
  assert.equal(
    proposalEnvelopeSchema.safeParse(maximalEnvelope(current, "controlHeavy"))
      .success,
    false,
  );
});

test("the snapshot and public-team byte ceilings are unreachable, so the form and field limits are what bind", () => {
  assert.ok(bytes(maximalSnapshot()) < limits.snapshotBytes);
  const team = (maximalEnvelope(current, "japanese") as { team: unknown }).team;
  assert.equal(publicTeamSchema.safeParse(team).success, true);
  assert.ok(bytes(team) < maxPublicTeamBytes);
});
