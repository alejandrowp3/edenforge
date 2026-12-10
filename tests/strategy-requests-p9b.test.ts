import assert from "node:assert/strict";
import { test } from "node:test";
import { teamCommandSchema } from "../src/features/team-builder/cloud-contract.ts";
import { teamSchema } from "../src/features/team-builder/model.ts";
import { proposalEnvelopeSchema } from "../src/features/strategy-requests/schema.ts";
import {
  proposalOriginParts,
  proposalTeam,
} from "../src/features/strategy-requests/save.ts";
import {
  holdSave,
  sendCopy,
  sendMarker,
  type SaveTarget,
  type SaveWork,
} from "../src/features/strategy-requests/save-client.ts";

const uuid = () => crypto.randomUUID();
const envelope = proposalEnvelopeSchema.parse({
  version: 1,
  team: {
    version: 1,
    name: "Synthetic P9b team",
    purpose: "Clear the gate",
    strategyNotes: "Break the barrier first.",
    slots: [
      { intent: "Opener", assignment: { formId: "aldo", notes: "Lead" } },
      { assignment: { formId: "gone-from-catalog" } },
      { assignment: null },
      { assignment: null },
      { assignment: null },
      { assignment: null },
    ],
    sidekicks: {
      main: { kind: "catalog", formId: "choco" },
      sub: { kind: "user-defined", name: "Field medic", style: "Heal" },
    },
  },
  guidance: { phases: [{ steps: [{ text: "Burst on turn 3", turn: 3 }] }] },
  videos: [{ id: "abcdefghijk", start: 65, note: "The opening" }],
});

test("D15: a saved team carries the formation and explanation, never guidance or videos", () => {
  let n = 0;
  const team = proposalTeam(
    envelope,
    () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  );
  assert.ok(teamSchema.safeParse(team).success);
  assert.equal(team.name, "Synthetic P9b team");
  assert.equal(team.strategyNotes, "Break the barrier first.");
  assert.equal(team.slots[0].assignment?.formId, "aldo");
  assert.deepEqual(team.sidekicks, envelope.team.sidekicks);
  const text = JSON.stringify(team);
  assert.equal(text.includes("Burst on turn 3"), false);
  assert.equal(text.includes("abcdefghijk"), false);
  assert.deepEqual(
    Object.keys(team).filter((k) => /guid|video/i.test(k)),
    [],
  );
});

test("the copy command names the revision, never the content", () => {
  const base = {
    generation: uuid(),
    commandId: "01990000-0000-7000-8000-000000000000",
  };
  const op = {
    kind: "import-proposal",
    requestId: uuid(),
    proposalId: uuid(),
    revision: 2,
  };
  assert.ok(teamCommandSchema.safeParse({ ...base, operation: op }).success);
  assert.ok(
    teamCommandSchema.safeParse({
      ...base,
      operation: { ...op, confirmation: "a".repeat(64) },
    }).success,
  );
  for (const bad of [
    { ...op, team: envelope.team },
    { ...op, content: envelope },
    { ...op, revision: 0 },
    { ...op, revision: 1.5 },
    { ...op, proposalId: "not-a-uuid" },
    { ...op, confirmation: "short" },
    {
      kind: "import-proposal",
      requestId: op.requestId,
      proposalId: op.proposalId,
    },
  ])
    assert.equal(
      teamCommandSchema.safeParse({ ...base, operation: bad }).success,
      false,
      JSON.stringify(bad),
    );
});

test("a proposal revision's origin is domain-separated and revision-specific", () => {
  const [r, p] = [uuid(), uuid()];
  const one = proposalOriginParts(r, p, 1);
  assert.equal(one[0], "strategy-proposal");
  // A Guest library copy is filed under [libraryId, teamId]: two UUIDs.
  assert.notEqual(one.length, 2);
  assert.notDeepEqual(one, proposalOriginParts(r, p, 2));
  assert.notDeepEqual(one, proposalOriginParts(uuid(), p, 1));
});

// ------------------------------------------------------------------ client

const target = (over: Partial<SaveTarget> = {}): SaveTarget => ({
  account: "acct-a",
  generation: uuid(),
  requestId: uuid(),
  proposalId: uuid(),
  revision: 1,
  ...over,
});
type Call = { url: string; body: Record<string, unknown> };
function server(answers: (((call: Call) => Response) | "network")[]): {
  fetcher: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const call = { url, body: JSON.parse(String(init.body)) };
    calls.push(call);
    const answer = answers.shift();
    if (!answer) throw new Error("unexpected call");
    if (answer === "network") throw new TypeError("network");
    return answer(call);
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const ack =
  (copy: "created" | "existing", teamId = uuid()) =>
  (call: Call) =>
    json(200, {
      generation: call.body.generation,
      commandId: call.body.commandId,
      copy,
      teams: [{ teamId, revision: copy === "existing" ? 4 : 1 }],
    });
const markerAck = (call: Call) => {
  const command = call.body.command as Record<string, unknown>;
  const operation = command.operation as Record<string, unknown>;
  return json(200, {
    kind: "save",
    generation: command.generation,
    commandId: command.commandId,
    requestId: operation.requestId,
    proposalId: operation.proposalId,
    revision: operation.revision,
    seenRevision: operation.revision,
    savedRevision: operation.revision,
    savedAt: new Date().toISOString(),
    changed: true,
  });
};
const work = (): SaveWork => ({ saves: new Map() });

test("a lost response is retried with the exact same command", async () => {
  const w = work();
  const t = target();
  const teamId = uuid();
  const { fetcher, calls } = server(["network", ack("created", teamId)]);
  const held = holdSave(w, t);
  assert.deepEqual(await sendCopy(w, held, fetcher), { kind: "uncertain" });
  // A retry finds the same held command, even from a new reader.
  const again = holdSave(w, t);
  assert.equal(again, held);
  assert.deepEqual(await sendCopy(w, again, fetcher), {
    kind: "saved",
    copy: "created",
    teamId,
  });
  assert.equal(calls[0].body.commandId, calls[1].body.commandId);
  assert.deepEqual(calls[0].body, calls[1].body);
  assert.equal(
    "team" in (calls[0].body.operation as object) ||
      "content" in (calls[0].body.operation as object),
    false,
  );
});

test("5xx is an unknown outcome and keeps the command; a refusal drops it", async () => {
  const w = work();
  const t = target();
  const { fetcher } = server([
    () => json(503, { error: "teams-unavailable" }),
    () => json(404, { error: "proposal-unavailable" }),
  ]);
  const held = holdSave(w, t);
  assert.deepEqual(await sendCopy(w, held, fetcher), { kind: "uncertain" });
  assert.equal(w.saves.size, 1);
  assert.deepEqual(await sendCopy(w, held, fetcher), { kind: "unavailable" });
  assert.equal(w.saves.size, 0);
  assert.notEqual(holdSave(w, t), held);
});

test("each refusal is reported as its own outcome", async () => {
  const cases: [number, Record<string, unknown>, string][] = [
    [409, { error: "team-capacity" }, "library-full"],
    [409, { error: "proposal-conflict" }, "stale-revision"],
    [404, { error: "proposal-unavailable" }, "unavailable"],
    [409, { error: "stale-generation" }, "generation-changed"],
    [401, { error: "session-expired" }, "session"],
    [403, { error: "account-changed" }, "session"],
    [
      409,
      {
        error: "copy-confirmation",
        confirmation: "b".repeat(64),
        findings: [{ previous: true }],
      },
      "deleted-before",
    ],
    [429, { error: "receipt-capacity" }, "refused"],
  ];
  for (const [status, body, kind] of cases) {
    const w = work();
    const { fetcher } = server([() => json(status, body)]);
    const outcome = await sendCopy(w, holdSave(w, target()), fetcher);
    assert.equal(outcome.kind, kind, JSON.stringify(body));
    if (outcome.kind === "deleted-before")
      assert.equal(outcome.confirmation, "b".repeat(64));
  }
});

test("a confirmed recreation is a new command that carries the confirmation", async () => {
  const w = work();
  const t = target();
  const first = holdSave(w, t);
  const { fetcher, calls } = server([
    () =>
      json(409, {
        error: "copy-confirmation",
        confirmation: "c".repeat(64),
        findings: [{ previous: true }],
      }),
    ack("created"),
  ]);
  const outcome = await sendCopy(w, first, fetcher);
  assert.equal(outcome.kind, "deleted-before");
  const confirmed = holdSave(w, t, "c".repeat(64));
  assert.notEqual(confirmed.copy.commandId, first.copy.commandId);
  assert.equal((await sendCopy(w, confirmed, fetcher)).kind, "saved");
  assert.equal(
    (calls[1].body.operation as { confirmation: string }).confirmation,
    "c".repeat(64),
  );
});

test("a held command never crosses accounts or generations", () => {
  const w = work();
  const t = target();
  const held = holdSave(w, t);
  assert.notEqual(holdSave(w, { ...t, account: "acct-b" }), held);
  assert.notEqual(holdSave(w, { ...t, generation: uuid() }), held);
  // A different revision is a different save altogether.
  const other = holdSave(w, { ...t, revision: 2 });
  assert.notEqual(other.copy.commandId, held.copy.commandId);
});

test("a mismatched acknowledgment is never taken as a save", async () => {
  const w = work();
  const { fetcher } = server([
    (call) =>
      json(200, {
        generation: call.body.generation,
        commandId: uuid(),
        copy: "created",
        teams: [{ teamId: uuid(), revision: 1 }],
      }),
  ]);
  assert.deepEqual(await sendCopy(w, holdSave(w, target()), fetcher), {
    kind: "uncertain",
  });
});

test("the marker follows a confirmed copy, names only that revision, and its failure never repeats the copy", async () => {
  const w = work();
  const t = target({ revision: 3 });
  const held = holdSave(w, t);
  await assert.rejects(sendMarker(w, held, server([]).fetcher));
  const { fetcher, calls } = server([
    ack("created"),
    () => json(429, { error: "quota-exceeded" }),
    "network",
    markerAck,
    markerAck,
  ]);
  assert.equal((await sendCopy(w, held, fetcher)).kind, "saved");
  // The marker refused: the copy stands and is not sent again.
  assert.deepEqual(await sendMarker(w, held, fetcher), {
    kind: "refused",
    code: "quota-exceeded",
  });
  assert.equal((await sendCopy(w, held, fetcher)).kind, "saved");
  assert.equal(calls.filter((c) => c.url === "/api/teams").length, 1);
  // Repair: an unknown marker outcome is retried with the same identity.
  assert.deepEqual(await sendMarker(w, held, fetcher), { kind: "uncertain" });
  const commandOf = (c: Call) =>
    c.body.command as {
      commandId: string;
      operation: { kind: string; revision: number };
    };
  const lost = commandOf(calls[2]);
  assert.deepEqual(await sendMarker(w, held, fetcher), { kind: "marked" });
  assert.equal(commandOf(calls[3]).commandId, lost.commandId);
  for (const call of calls.slice(1, 4)) {
    assert.equal(commandOf(call).operation.kind, "save");
    assert.equal(commandOf(call).operation.revision, 3);
  }
  // Settled: the held save is released.
  assert.equal(w.saves.size, 0);
});
