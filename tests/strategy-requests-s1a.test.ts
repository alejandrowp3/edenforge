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

test("realistic contributions are valid; field maxima in CJK and emoji are not", () => {
  const scenarios = contributionScenarios(current);
  for (const key of ["quick", "typical", "detailed", "detailed-multilingual"]) {
    const scenario = scenarios.find((entry) => entry.key === key)!;
    assert.equal(
      proposalEnvelopeSchema.safeParse(scenario.envelope).success,
      true,
      key,
    );
  }
  // Measured S1a finding: every field can be inside its own limit while the
  // envelope exceeds `proposalBytes`. Remove this only together with the limit.
  for (const style of ["japanese", "emoji"] as const) {
    const envelope = maximalEnvelope(current, style);
    const parsed = proposalEnvelopeSchema.safeParse(envelope);
    assert.equal(parsed.success, false, style);
    assert.ok(bytes(envelope) > limits.proposalBytes, style);
  }
  for (const style of ["ascii", "varied", "spanish", "multilingual"] as const) {
    assert.equal(
      proposalEnvelopeSchema.safeParse(maximalEnvelope(current, style)).success,
      true,
      style,
    );
  }
  assert.equal(textStyleKeys.length, 6);
});

test("the snapshot and public-team byte ceilings are unreachable, so the form and field limits are what bind", () => {
  assert.ok(bytes(maximalSnapshot()) < limits.snapshotBytes);
  const team = (maximalEnvelope(current, "japanese") as { team: unknown }).team;
  assert.equal(publicTeamSchema.safeParse(team).success, true);
  assert.ok(bytes(team) < maxPublicTeamBytes);
});
