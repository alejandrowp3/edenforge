/**
 * S1a computational benchmarks for the merged P1 pure functions.
 *
 * Warm-up, repeated samples and p50/p95/p99 per operation. These are local CPU
 * timings of pure functions on one developer machine: they bound the CPU cost a
 * request can add, and they are not Production request latency. Database latency,
 * contention and durable quota costs are deferred to S1b.
 *
 * Run: pnpm measure:benchmarks
 */
import {
  normalizeProposalDraft,
  proposalEnvelopeSchema,
  readProposalEnvelope,
  snapshotSchema,
} from "../../src/features/strategy-requests/schema.ts";
import {
  projectStrategySnapshot,
  snapshotCollectionAvailability,
} from "../../src/features/strategy-requests/snapshot.ts";
import { formAvailability } from "../../src/features/strategy-requests/status.ts";
import { parseYouTubeReference } from "../../src/features/strategy-requests/video.ts";
import {
  catalogFixtures,
  contributionScenarios,
  disclosureCombinations,
  disclosureKey,
  fullDisclosure,
  playerScenarios,
} from "../../tests/fixtures/strategy-requests-s1a.ts";
import {
  benchmark,
  environment,
  table,
  writeResult,
  type BenchmarkResult,
} from "./lib.ts";

const catalogs = catalogFixtures();
const current = catalogs[0];
const players = playerScenarios(catalogs);
const byKey = new Map(players.map((player) => [player.key, player]));
const measured = [
  "new-player",
  "mid-game",
  "experienced",
  "completionist",
  "completionist-5x",
  "snapshot-form-cap",
].map((key) => byKey.get(key)!);

const snapshotsByScenario = new Map(
  measured.map((player) => [
    player.key,
    projectStrategySnapshot(
      player.collection,
      fullDisclosure,
      player.catalog.map,
    ),
  ]),
);

const results: BenchmarkResult[] = [];

/* ------------------------------------------------ snapshot projection */

for (const player of measured) {
  results.push(
    benchmark(
      "projectStrategySnapshot",
      `${player.key} (${player.ownedForms} owned)`,
      () =>
        projectStrategySnapshot(
          player.collection,
          fullDisclosure,
          player.catalog.map,
        ),
      { batch: 1, samples: 40, warmupBatches: 10 },
    ),
  );
}

/** Disclosure gating costs the same either way: undisclosed fields are stored as null. */
const completionist = byKey.get("completionist")!;
for (const disclosure of disclosureCombinations) {
  results.push(
    benchmark(
      "projectStrategySnapshot by disclosure",
      `completionist ${disclosureKey(disclosure)}`,
      () =>
        projectStrategySnapshot(
          completionist.collection,
          disclosure,
          completionist.catalog.map,
        ),
      { batch: 1, samples: 30, warmupBatches: 8 },
    ),
  );
}

/* ------------------------------------------------------ schema validation */

for (const player of measured) {
  const snapshot = snapshotsByScenario.get(player.key)!;
  results.push(
    benchmark(
      "snapshotSchema.parse",
      `${player.key} (${snapshot.forms.length} forms)`,
      () => snapshotSchema.parse(snapshot),
      { batch: 1, samples: 40, warmupBatches: 10 },
    ),
  );
}

/** The aggregate byte check inside `checkPayload`, isolated from the rest of validation. */
for (const key of ["completionist", "snapshot-form-cap"]) {
  const snapshot = snapshotsByScenario.get(key)!;
  results.push(
    benchmark(
      "checkPayload cost in isolation",
      `JSON.stringify + TextEncoder, ${key}`,
      () => new TextEncoder().encode(JSON.stringify(snapshot)).byteLength,
      { batch: 1, samples: 40, warmupBatches: 10 },
    ),
  );
}

/* ---------------------------------------- collection availability adapter */

for (const player of measured) {
  const snapshot = snapshotsByScenario.get(player.key)!;
  results.push(
    benchmark(
      "snapshotCollectionAvailability",
      `${player.key} (${snapshot.forms.length} forms)`,
      () => snapshotCollectionAvailability(snapshot, player.catalog.map),
      { batch: 1, samples: 40, warmupBatches: 10 },
    ),
  );
}

/* ------------------------------------------- per-form availability lookup */

const capPlayer = byKey.get("snapshot-form-cap")!;
const capSnapshot = snapshotsByScenario.get("snapshot-form-cap")!;
const completionistSnapshot = snapshotsByScenario.get("completionist")!;

for (const [position, index] of [
  ["first", 0],
  ["middle", Math.floor(capSnapshot.forms.length / 2)],
  ["last", capSnapshot.forms.length - 1],
  ["absent", -1],
] as const) {
  const formId =
    index === -1 ? "not-in-this-snapshot" : capSnapshot.forms[index].formId;
  results.push(
    benchmark(
      "formAvailability (2500-form snapshot)",
      `${position} form`,
      () => formAvailability(capSnapshot, formId, capPlayer.catalog.map),
      { batch: 200, samples: 40, warmupBatches: 10 },
    ),
  );
}

/** What a request page actually does: derive availability for the six team slots. */
for (const [label, snapshot, player] of [
  ["completionist (332 forms)", completionistSnapshot, completionist],
  ["form ceiling (2500 forms)", capSnapshot, capPlayer],
] as const) {
  const ids = [0, 1, 2, 3, 4, 5].map(
    (offset) =>
      snapshot.forms[
        Math.min(
          snapshot.forms.length - 1,
          offset * Math.floor(snapshot.forms.length / 6),
        )
      ].formId,
  );
  results.push(
    benchmark(
      "formAvailability for a six-slot team",
      label,
      () => ids.map((id) => formAvailability(snapshot, id, player.catalog.map)),
      { batch: 50, samples: 40, warmupBatches: 10 },
    ),
  );
}

/* ---------------------------------------------------- proposal validation */

const contributions = contributionScenarios(current).filter(
  (scenario) => proposalEnvelopeSchema.safeParse(scenario.envelope).success,
);

for (const scenario of contributions) {
  results.push(
    benchmark(
      "proposalEnvelopeSchema.parse",
      scenario.key,
      () => proposalEnvelopeSchema.parse(scenario.envelope),
      { batch: 20, samples: 40, warmupBatches: 10 },
    ),
  );
}

for (const scenario of contributions.slice(0, 3)) {
  results.push(
    benchmark(
      "readProposalEnvelope",
      scenario.key,
      () => readProposalEnvelope(scenario.envelope),
      { batch: 20, samples: 40, warmupBatches: 10 },
    ),
  );
}

results.push(
  benchmark(
    "readProposalEnvelope",
    "unsupported future version (early return)",
    () => readProposalEnvelope({ version: 2, anything: true }),
    { batch: 2000, samples: 40, warmupBatches: 10 },
  ),
);

const detailed = contributions.find((scenario) => scenario.key === "detailed")!;
results.push(
  benchmark(
    "normalizeProposalDraft",
    "detailed draft (6 phases, 32 steps)",
    () => normalizeProposalDraft(detailed.envelope),
    { batch: 200, samples: 40, warmupBatches: 10 },
  ),
);

/* ------------------------------------------------------- YouTube parsing */

const videoCorpus = [
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1h2m3s",
  "https://youtu.be/dQw4w9WgXcQ",
  "https://m.youtube.com/shorts/dQw4w9WgXcQ",
  "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=oHg5SJYRHA0",
  "https://vimeo.com/123456789",
  '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>',
  "https://www.youtube.com:443/watch?v=dQw4w9WgXcQ",
  "not a url at all",
];
results.push(
  benchmark(
    "parseYouTubeReference",
    "accepted watch URL with h/m/s timestamp",
    () => parseYouTubeReference(videoCorpus[0]),
    { batch: 1000, samples: 40, warmupBatches: 10 },
  ),
);
results.push(
  benchmark(
    "parseYouTubeReference",
    "rejected embed HTML",
    () => parseYouTubeReference(videoCorpus[6]),
    { batch: 1000, samples: 40, warmupBatches: 10 },
  ),
);
results.push(
  benchmark(
    "parseYouTubeReference",
    `mixed corpus of ${videoCorpus.length} inputs`,
    () => videoCorpus.map((input) => parseYouTubeReference(input)),
    { batch: 200, samples: 40, warmupBatches: 10 },
  ),
);

/* ---------------------------------------------------------------- output */

const derived = {
  nsPerFormProjected: Object.fromEntries(
    measured.map((player) => {
      const row = results.find(
        (entry) =>
          entry.group === "projectStrategySnapshot" &&
          entry.name.startsWith(player.key),
      )!;
      return [
        player.key,
        Number((row.p50Ns / Math.max(1, player.ownedForms)).toFixed(1)),
      ];
    }),
  ),
  nsPerFormValidated: Object.fromEntries(
    measured.map((player) => {
      const forms = snapshotsByScenario.get(player.key)!.forms.length;
      const row = results.find(
        (entry) =>
          entry.group === "snapshotSchema.parse" &&
          entry.name.startsWith(player.key),
      )!;
      return [player.key, Number((row.p50Ns / Math.max(1, forms)).toFixed(1))];
    }),
  ),
};

const payload = {
  kind: "strategy-requests-s1a-benchmarks",
  environment: environment(),
  methodology: {
    timer: "process.hrtime.bigint()",
    warmup: "10 batches before timing (8 for the disclosure sweep)",
    samples: "30-40 timed samples per case",
    reported: "nanoseconds per single operation, p50/p95/p99 over the samples",
    caveat:
      "Single-process, single-machine CPU timings with a warm JIT. They are an upper bound on the pure-function cost of a request and not a latency budget.",
  },
  results,
  derived,
};

const path = writeResult(
  "docs/measurements/strategy-requests-s1a/benchmarks.json",
  payload,
);

console.log("# Strategy Requests S1a — computational benchmarks\n");
console.log(
  `Environment: ${payload.environment.node} on ${payload.environment.os}, ` +
    `${payload.environment.cpuModel} (${payload.environment.cpuCount} logical cores)\n`,
);

const groups = [...new Set(results.map((entry) => entry.group))];
for (const group of groups) {
  console.log(`## ${group}\n`);
  console.log(
    table(
      results
        .filter((entry) => entry.group === group)
        .map((entry) => ({
          case: entry.name,
          batch: entry.batch,
          "p50 µs": Number((entry.p50Ns / 1000).toFixed(3)),
          "p95 µs": Number((entry.p95Ns / 1000).toFixed(3)),
          "p99 µs": Number((entry.p99Ns / 1000).toFixed(3)),
          "ops/s": entry.opsPerSecond,
        })),
    ),
  );
  console.log("");
}

console.log("## Derived per-form cost (nanoseconds)\n");
console.log(
  table(
    Object.keys(derived.nsPerFormProjected).map((key) => ({
      scenario: key,
      "projection ns/form": derived.nsPerFormProjected[key],
      "validation ns/form": derived.nsPerFormValidated[key],
    })),
  ),
);

console.log(`\nRaw results written to ${path}`);
