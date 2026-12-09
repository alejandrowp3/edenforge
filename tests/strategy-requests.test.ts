import assert from "node:assert/strict";
import test from "node:test";
import { formSchema } from "../src/features/catalog/schema.ts";
import { publicTeamSchema } from "../src/features/team-sharing/projection.ts";
import { limits } from "../src/features/strategy-requests/limits.ts";
import {
  normalizeProposalDraft,
  proposalEnvelopeSchema,
  readProposalEnvelope,
  requestInputSchema,
  snapshotSchema,
  strategyErrorCodes,
} from "../src/features/strategy-requests/schema.ts";
import {
  projectStrategySnapshot,
  snapshotCollectionAvailability,
} from "../src/features/strategy-requests/snapshot.ts";
import { formAvailability } from "../src/features/strategy-requests/status.ts";
import {
  parseYouTubeReference,
  videoSchema,
} from "../src/features/strategy-requests/video.ts";

const team = {
  version: 1,
  name: "Team",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })),
  sidekicks: { main: null, sub: null },
};
const form = formSchema.parse({
  id: "aldo",
  identityId: "aldo",
  name: "Aldo",
  sourceId: "aldo",
  style: "NS",
  elements: [],
  stellar: true,
});
const catalog = new Map([[form.id, form]]);
const disclosure = { stellar: true, rarity: true, points: true };

test("PublicTeam remains unchanged; ordered steps and optional labels do not depend on turns or occupied slots", () => {
  assert.equal(publicTeamSchema.safeParse(team).success, true);
  const input = {
    version: 1,
    team,
    guidance: {
      phases: [
        {
          steps: [
            { text: "First", turn: 9, actors: [0, 4] },
            { text: "Second", turn: 1, anotherForce: true },
            { actors: [5] },
          ],
        },
      ],
    },
  };
  const result = proposalEnvelopeSchema.parse(input);
  assert.deepEqual(result.team, team);
  assert.deepEqual(
    result.guidance?.phases[0].steps.map((s) => s.turn),
    [9, 1, undefined],
  );
  assert.deepEqual(result.guidance?.phases[0].steps[0].actors, [0, 4]);
  assert.equal(
    proposalEnvelopeSchema.safeParse({ ...input, version: 2 }).success,
    false,
  );
  assert.deepEqual(readProposalEnvelope({ ...input, version: 2 }), {
    status: "unsupported-version",
  });
  assert.equal(readProposalEnvelope(input).status, "supported");
  assert.equal(
    proposalEnvelopeSchema.safeParse({ ...input, extra: true }).success,
    false,
  );
  for (const actors of [[6], [-1], [0, 0], [1.5]])
    assert.equal(
      proposalEnvelopeSchema.safeParse({
        ...input,
        guidance: { phases: [{ steps: [{ actors }] }] },
      }).success,
      false,
    );
  assert.equal(
    proposalEnvelopeSchema.safeParse({
      ...input,
      guidance: { phases: [{ steps: [{ anotherForce: false }] }] },
    }).success,
    false,
  );
});

test("draft cleanup removes empty steps without concealing malformed fields", () => {
  const draft = {
    version: 1,
    team,
    guidance: {
      phases: [
        {
          steps: [
            { text: " " },
            { text: " ", actors: [0] },
            { text: "x", turn: 2 },
          ],
        },
      ],
    },
  };
  const output = proposalEnvelopeSchema.parse(normalizeProposalDraft(draft));
  assert.deepEqual(output.guidance?.phases[0].steps, [
    { actors: [0] },
    { text: "x", turn: 2 },
  ]);
  assert.equal(
    proposalEnvelopeSchema.safeParse(
      normalizeProposalDraft({
        ...draft,
        guidance: { phases: [{ steps: [{ bogus: true }] }] },
      }),
    ).success,
    false,
  );
});

test("limits, invalid Unicode, nulls and unknown fields fail closed", () => {
  const step = { text: "界".repeat(400) };
  const large = {
    version: 1,
    team: { ...team, strategyNotes: "x".repeat(4000) },
    guidance: {
      phases: [
        { steps: Array(20).fill(step) },
        { steps: Array(20).fill(step) },
      ],
    },
  };
  // Larger than the original 48 KiB ceiling, inside the one decided in S1a.
  const largeBytes = new TextEncoder().encode(JSON.stringify(large)).length;
  assert.ok(largeBytes > 48 * 1024 && largeBytes <= limits.proposalBytes);
  assert.equal(proposalEnvelopeSchema.safeParse(large).success, true);
  assert.equal(
    proposalEnvelopeSchema.safeParse({
      version: 1,
      team: { ...team, name: "bad\ud800" },
    }).success,
    false,
  );
  assert.equal(
    proposalEnvelopeSchema.safeParse({
      version: 1,
      team: { ...team, name: "bad\0text" },
    }).success,
    false,
  );
  assert.equal(
    videoSchema.safeParse({ id: "abcdefghijk", note: "bad\ud800" }).success,
    false,
  );
  assert.equal(
    proposalEnvelopeSchema.safeParse({
      version: 1,
      team,
      guidance: { phases: Array(7).fill({ steps: [] }) },
    }).success,
    false,
  );
  assert.equal(
    requestInputSchema.safeParse({
      title: "x",
      description: "y",
      expiresInDays: 30,
      disclosure,
      source: "cloud",
      unexpected: true,
    }).success,
    false,
  );
  assert.deepEqual(strategyErrorCodes, [
    "request-unavailable",
    "request-closed",
    "snapshot-stale",
    "proposal-conflict",
    "quota-exceeded",
    "limit-reached",
    "command-conflict",
    "command-expired",
    "request-exists",
    "revision-conflict",
    "expiry-required",
    "not-accepting",
    "invalid-input",
    "payload-too-large",
    "video-invalid",
  ]);
});

test("snapshot shares only owned forms and preserves false, zero and unknown distinctly", () => {
  const source = {
    forms: {
      aldo: { owned: true, stellar: false, rarity: 5 },
      unknown: { owned: true },
      other: { owned: false },
    },
    points: { aldo: 0 },
  };
  const snapshot = projectStrategySnapshot(source, disclosure, catalog);
  assert.deepEqual(snapshot.forms, [
    { formId: "aldo", awakened: false, rarity: 5, points: 0 },
    { formId: "unknown", awakened: null, rarity: null, points: null },
  ]);
  assert.deepEqual(formAvailability(snapshot, "aldo", catalog), {
    ownership: "owned",
    awakening: "eligible-not-awakened",
    recordedAwakened: false,
    rarity: 5,
    points: 0,
  });
  assert.deepEqual(
    formAvailability(
      {
        ...snapshot,
        forms: [
          { formId: "unknown", awakened: false, rarity: null, points: null },
        ],
      },
      "unknown",
      catalog,
    ),
    {
      ownership: "owned",
      awakening: "not-awakened-eligibility-unknown",
      recordedAwakened: false,
      rarity: null,
      points: null,
    },
  );
  assert.deepEqual(formAvailability(snapshot, "other", catalog), {
    ownership: "not-shared-as-owned",
  });
  const hidden = projectStrategySnapshot(
    source,
    { stellar: false, rarity: false, points: false },
    catalog,
  );
  assert.deepEqual(hidden.forms[0], {
    formId: "aldo",
    awakened: null,
    rarity: null,
    points: null,
  });
  assert.equal(
    snapshotSchema.safeParse({
      ...hidden,
      forms: [{ ...hidden.forms[0], points: 0 }],
    }).success,
    false,
  );
  assert.equal(
    snapshotSchema.safeParse({
      ...snapshot,
      forms: [snapshot.forms[0], snapshot.forms[0]],
    }).success,
    false,
  );
  assert.deepEqual(snapshotCollectionAvailability(null, catalog), {
    status: "unavailable",
  });
  const available = snapshotCollectionAvailability(snapshot, catalog);
  assert.equal(available.status, "available");
  if (available.status === "available") {
    assert.equal(available.collection.points.aldo, 0);
    assert.equal(available.collection.forms.aldo.stellar, false);
  }
  assert.deepEqual(source.forms.other, { owned: false });
});

test("YouTube parser accepts only exact hosts and known paths; normalizes time without fetching", () => {
  const id = "abcdefghijk";
  for (const url of [
    `https://youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=${id}&list=ignored`,
    `https://m.youtube.com/shorts/${id}`,
    `https://youtube.com/live/${id}`,
    `https://youtu.be/${id}`,
    `https://youtube-nocookie.com/embed/${id}`,
  ])
    assert.deepEqual(parseYouTubeReference(url), { ok: true, video: { id } });
  for (const url of [
    `https://youtube.com.evil.test/watch?v=${id}`,
    `https://youtube.com:443/watch?v=${id}`,
    `https://user@youtube.com/watch?v=${id}`,
    `https://youtube-nocookie.com/watch?v=${id}`,
    `<iframe src="https://youtube.com/embed/${id}"></iframe>`,
    `javascript:alert(1)`,
    `https://evil.test/${id}`,
    `https://youtube.com/watch?v=bad`,
    `https://youtube.com/watch?v=${id}&v=${id}`,
  ])
    assert.deepEqual(parseYouTubeReference(url), {
      ok: false,
      code: "video-invalid",
    });
  assert.deepEqual(parseYouTubeReference(`https://youtu.be/${id}?t=1h2m3s`), {
    ok: true,
    video: { id, start: 3723 },
  });
  assert.deepEqual(
    parseYouTubeReference(`https://youtu.be/${id}?t=90s`, {
      startOverride: "2:03",
    }),
    { ok: true, video: { id, start: 123 } },
  );
  assert.deepEqual(
    parseYouTubeReference(`https://youtu.be/${id}?start=50000`),
    { ok: true, video: { id }, warning: "timestamp-ignored" },
  );
  assert.deepEqual(
    parseYouTubeReference(`https://youtu.be/${id}?t=garbage`, {
      startOverride: 0,
    }),
    { ok: true, video: { id, start: 0 } },
  );
  const request = requestInputSchema.parse({
    title: "x",
    description: "y",
    expiresInDays: 30,
    disclosure,
    source: "cloud",
    videos: [{ id }, { id, start: 10 }],
  });
  assert.deepEqual(request.videos, [{ id }]);
});
