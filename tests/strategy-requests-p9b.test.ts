import assert from "node:assert/strict";
import { test } from "node:test";
import { teamCommandSchema } from "../src/features/team-builder/cloud-contract.ts";
import { teamSchema } from "../src/features/team-builder/model.ts";
import { proposalEnvelopeSchema } from "../src/features/strategy-requests/schema.ts";
import {
  proposalOriginParts,
  proposalTeam,
} from "../src/features/strategy-requests/save.ts";
import { QueryClient } from "@tanstack/react-query";
import { clearStrategyAccount } from "../src/features/strategy-requests/keys.ts";
import {
  currentGeneration,
  generationScoped,
  generationTick,
  observeGeneration,
} from "../src/features/strategy-requests/generation.ts";
import * as saveClient from "../src/features/strategy-requests/save-client.ts";
import * as strategyKeys from "../src/features/strategy-requests/keys.ts";

/** One read of the account, sent now and answered in `generation`: the shared authority's only input (P9a F41-6). */
const read = (client: QueryClient, account: string, generation: string) =>
  observeGeneration(client, account, generation, generationTick());
import {
  holdSave,
  markSave,
  resultCurrent,
  runSave,
  runningSave,
  saveStore,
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

/* R1 F42-1: retired save work stays inert. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}
const late =
  (g: { opened: Promise<void> }, answer: (call: Call) => Response) =>
  (call: Call) =>
    g.opened.then(() => answer(call)) as unknown as Response;
const markers = (calls: Call[]) =>
  calls.filter((c) => c.url.endsWith("/moderation"));
const copies = (calls: Call[]) => calls.filter((c) => c.url === "/api/teams");

test("F42-1: account A → B → A while the copy is pending: the late success starts no marker", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const g = gate();
  const { fetcher, calls } = server([late(g, ack("created"))]);
  let refreshed = 0;
  const run = runSave(client, t, { fetcher, onSaved: () => refreshed++ });
  clearStrategyAccount(client, t.account); // → B
  read(client, t.account, t.generation); // → A again: a new session
  saveStore(client, t); // and its own store
  g.open();
  const result = await run;
  assert.equal(result.retired, true);
  assert.equal(result.copy.kind, "saved");
  assert.equal(markers(calls).length, 0);
  assert.equal(refreshed, 0);
  assert.equal(runningSave(client, t), undefined);
});

test("F42-1: a late marker answer after cleanup (success or 401) is retired", async () => {
  for (const answer of [
    markerAck,
    () => json(401, { error: "unauthenticated" }),
  ]) {
    const client = new QueryClient();
    const t = target();
    read(client, t.account, t.generation);
    const g = gate();
    const { fetcher } = server([ack("created"), late(g, answer)]);
    let refreshed = 0;
    const run = runSave(client, t, { fetcher, onSaved: () => refreshed++ });
    await new Promise((r) => setTimeout(r, 10));
    clearStrategyAccount(client, t.account);
    g.open();
    const result = await run;
    assert.equal(result.retired, true, "a retired result expires nothing");
    assert.equal(refreshed, 0);
  }
});

test("F42-1: recovery G1 → G2: G2 never joins G1, and G1's late success starts nothing", async () => {
  const client = new QueryClient();
  const g1 = target();
  read(client, g1.account, g1.generation);
  const g2 = { ...g1, generation: uuid() };
  const g = gate();
  const { fetcher, calls } = server([
    late(g, ack("created")),
    ack("existing"),
    markerAck,
  ]);
  const first = runSave(client, g1, { fetcher });
  // A reader now reads the account in G2.
  read(client, g1.account, g2.generation);
  assert.equal(runningSave(client, g2), undefined);
  const second = runSave(client, g2, { fetcher });
  assert.notEqual(first, second);
  const g2result = await second;
  assert.deepEqual(g2result.marker, { kind: "marked" });
  g.open();
  const g1result = await first;
  assert.equal(g1result.retired, true);
  assert.equal(copies(calls).length, 2);
  assert.notEqual(
    copies(calls)[0].body.commandId,
    copies(calls)[1].body.commandId,
  );
  assert.equal(copies(calls)[1].body.generation, g2.generation);
  assert.equal(markers(calls).length, 1, "only G2 marks");
});

test("F42-1: same-account navigation joins the running save", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const g = gate();
  const { fetcher, calls } = server([late(g, ack("created")), markerAck]);
  const run = runSave(client, t, { fetcher });
  // The reader is left and opened again in the same account and generation.
  read(client, t.account, t.generation);
  assert.equal(runningSave(client, t), run);
  assert.equal(runSave(client, t, { fetcher }), run);
  g.open();
  assert.deepEqual((await run).marker, { kind: "marked" });
  assert.equal(copies(calls).length, 1);
});

test("F42-1: a current-session marker failure is recoverable, and Mark as saved never copies", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const { fetcher, calls } = server([
    ack("created"),
    () => json(503, { error: "strategy-requests-unavailable" }),
    markerAck,
  ]);
  const first = await runSave(client, t, { fetcher });
  assert.deepEqual(first.marker, { kind: "uncertain" });
  const again = await markSave(client, t, { from: first, fetcher });
  assert.deepEqual(again.marker, { kind: "marked" });
  assert.equal(again.copy.kind, "saved");
  assert.equal(copies(calls).length, 1, "Mark as saved sent no copy");
  const [lost, repaired] = markers(calls).map(
    (c) => (c.body.command as { commandId: string }).commandId,
  );
  assert.equal(lost, repaired, "the unknown marker is repeated, not replaced");
  // Nothing held any more (settled, or retired): Mark as saved sends nothing at all.
  const nothing = await markSave(client, t, { fetcher: server([]).fetcher });
  assert.equal(nothing.retired, true);
  const other = target();
  const gone = await markSave(new QueryClient(), other, {
    fetcher: server([]).fetcher,
  });
  assert.equal(gone.retired, true);
});

/* R2 F42-5: observed generation authority is separate from where work is stored. */
test("F42-5: a stale G1 target cannot send, create a store, or retire G2's work", async () => {
  const client = new QueryClient();
  const g1 = target();
  const g2 = { ...g1, generation: uuid() };
  read(client, g1.account, g1.generation);
  const g = gate();
  const { fetcher, calls } = server([late(g, ack("created")), markerAck]);
  read(client, g2.account, g2.generation);
  const pending = runSave(client, g2, { fetcher });
  // The old dialog: a new decision, a confirmation, a retry, and Mark as saved.
  for (const options of [
    { intent: "save" as const },
    { intent: "confirm" as const, confirmation: "a".repeat(64) },
    { intent: "retry" as const },
  ]) {
    const stale = await runSave(client, g1, { ...options, fetcher });
    assert.deepEqual(stale.copy, { kind: "generation-changed" });
  }
  assert.equal((await markSave(client, g1, { fetcher })).retired, true);
  assert.equal(calls.length, 1, "only G2's copy was sent");
  assert.equal(calls[0].body.generation, g2.generation);
  assert.equal(runningSave(client, g1), undefined);
  assert.equal(runningSave(client, g2), pending, "G2's pending work is intact");
  g.open();
  assert.deepEqual((await pending).marker, { kind: "marked" });
});

test("F42-5: late G1 answers (success, 401, 403) after G2 is observed are retired; so is a pending marker", async () => {
  for (const answer of [
    ack("created"),
    () => json(401, { error: "unauthenticated" }),
    () => json(403, { error: "forbidden" }),
  ]) {
    const client = new QueryClient();
    const g1 = target();
    read(client, g1.account, g1.generation);
    const g = gate();
    const { fetcher, calls } = server([late(g, answer)]);
    let refreshed = 0;
    const run = runSave(client, g1, { fetcher, onSaved: () => refreshed++ });
    read(client, g1.account, uuid());
    g.open();
    const result = await run;
    assert.equal(result.retired, true);
    assert.equal(markers(calls).length, 0);
    assert.equal(refreshed, 0);
  }
  const client = new QueryClient();
  const g1 = target();
  read(client, g1.account, g1.generation);
  const g = gate();
  const { fetcher } = server([ack("created"), late(g, markerAck)]);
  const run = runSave(client, g1, { fetcher });
  await new Promise((r) => setTimeout(r, 10));
  read(client, g1.account, uuid());
  g.open();
  assert.equal((await run).retired, true);
});

/* R2 F42-6: a new decision asks the server; only a retry repeats the held command. */
test("F42-6: after a partial save and a deletion, a new Save asks the server and gets the recreation question", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const confirmation = "c".repeat(64);
  const { fetcher, calls } = server([
    ack("created"),
    () => json(503, { error: "strategy-requests-unavailable" }),
    () => json(409, { error: "copy-confirmation", confirmation }),
  ]);
  const first = await runSave(client, t, { fetcher });
  assert.equal(first.copy.kind, "saved");
  assert.deepEqual(first.marker, { kind: "uncertain" });
  // The team is deleted elsewhere; the requester chooses Save again.
  const again = await runSave(client, t, { intent: "save", fetcher });
  assert.deepEqual(again.copy, { kind: "deleted-before", confirmation });
  const sent = copies(calls);
  assert.equal(sent.length, 2, "the new decision was sent to the server");
  assert.notEqual(sent[0].body.commandId, sent[1].body.commandId);
});

test("F42-6: an unknown outcome is retried with the exact held command; a new Save is a new command", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const { fetcher, calls } = server([
    "network",
    ack("created"),
    markerAck,
    ack("existing"),
    markerAck,
  ]);
  const unknown = await runSave(client, t, { fetcher });
  assert.deepEqual(unknown.copy, { kind: "uncertain" });
  const retried = await runSave(client, t, {
    intent: "retry",
    from: unknown,
    fetcher,
  });
  assert.equal(retried.copy.kind, "saved");
  assert.deepEqual(copies(calls)[0].body, copies(calls)[1].body);
  const renewed = await runSave(client, t, { intent: "save", fetcher });
  assert.deepEqual(
    renewed.copy.kind === "saved" && renewed.copy.copy,
    "existing",
  );
  assert.notEqual(
    copies(calls)[2].body.commandId,
    copies(calls)[0].body.commandId,
  );
});

/* Integration with the shared account-generation authority (P9a F41-6, #43). */
test("integration: save work is generation-scoped in the shared authority; no second mechanism exists", () => {
  assert.ok(generationScoped.has("save-work"));
  assert.ok(generationScoped.has("seen-markers"));
  assert.equal("observeSaveGeneration" in saveClient, false);
  assert.equal("retireSaves" in saveClient, false);
  assert.equal("strategySaveAuthorityKey" in strategyKeys, false);
});

test("integration: any read observing G2 (overview, proposals or contributors) retires G1 save work; a cached copy does not establish anything", async () => {
  const client = new QueryClient();
  const g1 = target();
  const g2 = { ...g1, generation: uuid() };
  read(client, g1.account, g1.generation);
  const g = gate();
  const { fetcher, calls } = server([late(g, ack("created"))]);
  const run = runSave(client, g1, { fetcher });
  // Whichever read it is, the observation is the same call; nothing else on
  // screen (a reader still showing G1) has to catch up first.
  read(client, g1.account, g2.generation);
  assert.equal(runningSave(client, g1), undefined, "G1's work is gone at once");
  g.open();
  const late1 = await run;
  assert.equal(late1.retired, true);
  assert.equal(markers(calls).length, 0, "no marker from G1");
  // A stale G1 dialog cannot restore G1's authority by trying again.
  const stale = await runSave(client, g1, { intent: "retry", fetcher });
  assert.deepEqual(stale.copy, { kind: "generation-changed" });
  assert.equal(currentGeneration(client, g1.account), g2.generation);
  assert.equal(copies(calls).length, 1);
});

test("integration: an older read cannot roll the authority back to G1", async () => {
  const client = new QueryClient();
  const g1 = target();
  const g2 = { ...g1, generation: uuid() };
  const before = generationTick(); // a G1 read sent before G2 is known
  read(client, g1.account, g1.generation);
  read(client, g1.account, g2.generation);
  observeGeneration(client, g1.account, g1.generation, before);
  assert.equal(currentGeneration(client, g1.account), g2.generation);
  const { fetcher, calls } = server([]);
  assert.deepEqual((await runSave(client, g1, { fetcher })).copy, {
    kind: "generation-changed",
  });
  assert.equal(calls.length, 0);
});

test("integration: ambiguous authority retires pending work and authorizes no new save until a later read settles it", async () => {
  const client = new QueryClient();
  const g1 = target();
  const g2 = { ...g1, generation: uuid() };
  const overlapping = generationTick(); // sent while G1 was being established
  read(client, g1.account, g1.generation);
  const g = gate();
  const { fetcher, calls } = server([
    late(g, ack("created")),
    ack("created"),
    markerAck,
  ]);
  const run = runSave(client, g1, { fetcher });
  observeGeneration(client, g1.account, g2.generation, overlapping);
  assert.equal(currentGeneration(client, g1.account), null, "ambiguous");
  const during = await runSave(client, g1, { fetcher });
  assert.deepEqual(during.copy, { kind: "generation-changed" });
  g.open();
  assert.equal((await run).retired, true);
  assert.equal(markers(calls).length, 0);
  // A read sent now settles it; a save in that generation works.
  read(client, g2.account, g2.generation);
  const ok = await runSave(client, g2, { fetcher });
  assert.equal(ok.copy.kind, "saved");
  assert.deepEqual(ok.marker, { kind: "marked" });
});

test("integration: a generation change during the refresh that follows a save makes its receipt not current", async () => {
  const client = new QueryClient();
  const g1 = target();
  read(client, g1.account, g1.generation);
  const { fetcher } = server([ack("created"), markerAck]);
  // The refresh a settlement starts is the read that observes the change.
  const result = await runSave(client, g1, {
    fetcher,
    onSaved: () => read(client, g1.account, uuid()),
  });
  assert.equal(result.copy.kind, "saved");
  assert.equal(resultCurrent(client, g1, result), false);
});

test("integration: a receipt stays current in its session and generation, and not after G2 or A→B→A", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const { fetcher } = server([
    ack("created"),
    markerAck,
    ack("created"),
    markerAck,
  ]);
  const receipt = await runSave(client, t, { fetcher });
  assert.equal(resultCurrent(client, t, receipt), true);
  read(client, t.account, t.generation); // a later read in the same generation
  assert.equal(resultCurrent(client, t, receipt), true);
  clearStrategyAccount(client, t.account); // → B
  read(client, t.account, t.generation); // → A again, same generation
  assert.equal(resultCurrent(client, t, receipt), false, "a new session");
  const again = await runSave(client, t, { fetcher });
  assert.equal(resultCurrent(client, t, again), true);
  read(client, t.account, uuid());
  assert.equal(resultCurrent(client, t, again), false, "a new generation");
});

/* Integration review F42-7: a retry is the original attempt or nothing. */
test("F42-7: unknown G1 outcome, ambiguity, G1 again: the old Try again sends nothing and mints no identity", async () => {
  const client = new QueryClient();
  const t = target();
  const overlapping = generationTick();
  read(client, t.account, t.generation);
  const { fetcher, calls } = server(["network", ack("created"), markerAck]);
  const unknown = await runSave(client, t, { fetcher });
  assert.deepEqual(unknown.copy, { kind: "uncertain" });
  observeGeneration(client, t.account, uuid(), overlapping); // ambiguous: the G1 store is removed
  assert.equal(currentGeneration(client, t.account), null);
  read(client, t.account, t.generation); // a later read settles G1 again
  const retried = await runSave(client, t, {
    intent: "retry",
    from: unknown,
    fetcher,
  });
  assert.equal(
    retried.retired,
    true,
    "the attempt is gone: a fresh decision is needed",
  );
  assert.equal(copies(calls).length, 1, "zero replacement POSTs");
  // A fresh explicit Save still asks the server and works.
  const fresh = await runSave(client, t, { intent: "save", fetcher });
  assert.equal(fresh.copy.kind, "saved");
  assert.notEqual(
    copies(calls)[1].body.commandId,
    copies(calls)[0].body.commandId,
  );
});

test("F42-7: after A→B→A the old Try again, confirmation and Mark as saved send nothing", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const confirmation = "d".repeat(64);
  const { fetcher, calls } = server([
    "network",
    () => json(409, { error: "copy-confirmation", confirmation }),
    ack("created"),
    () => json(503, { error: "strategy-requests-unavailable" }),
  ]);
  const unknown = await runSave(client, t, { fetcher });
  clearStrategyAccount(client, t.account);
  read(client, t.account, t.generation);
  assert.equal(
    (await runSave(client, t, { intent: "retry", from: unknown, fetcher }))
      .retired,
    true,
  );
  assert.equal(copies(calls).length, 1);
  const asked = await runSave(client, t, { intent: "save", fetcher });
  assert.equal(asked.copy.kind, "deleted-before");
  clearStrategyAccount(client, t.account);
  read(client, t.account, t.generation);
  assert.equal(
    (
      await runSave(client, t, {
        intent: "confirm",
        confirmation,
        from: asked,
        fetcher,
      })
    ).retired,
    true,
  );
  assert.equal(copies(calls).length, 2);
  const partial = await runSave(client, t, { intent: "save", fetcher });
  assert.deepEqual(partial.marker, { kind: "uncertain" });
  clearStrategyAccount(client, t.account);
  read(client, t.account, t.generation);
  assert.equal(
    (await markSave(client, t, { from: partial, fetcher })).retired,
    true,
  );
  assert.equal(markers(calls).length, 1);
});

test("F42-7: a retained attempt is retried byte-identically", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const { fetcher, calls } = server(["network", ack("created"), markerAck]);
  const unknown = await runSave(client, t, { fetcher });
  const retried = await runSave(client, t, {
    intent: "retry",
    from: unknown,
    fetcher,
  });
  assert.equal(retried.copy.kind, "saved");
  assert.equal(copies(calls).length, 2);
  assert.equal(
    JSON.stringify(copies(calls)[0].body),
    JSON.stringify(copies(calls)[1].body),
  );
});

/* Integration review F42-8: the refresh a settlement starts is awaited before anything is published. */
test("F42-8: a save whose own asynchronous refresh observes G2 is retired, not published", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const g = gate();
  const { fetcher } = server([ack("created"), markerAck]);
  const run = runSave(client, t, {
    fetcher,
    // The refresh's reads are answered later, in G2.
    onSaved: async () => {
      const sentAt = generationTick();
      await g.opened;
      observeGeneration(client, t.account, uuid(), sentAt);
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  g.open();
  const result = await run;
  assert.equal(result.retired, true);
});

test("F42-8: the same for marker repair", async () => {
  const client = new QueryClient();
  const t = target();
  read(client, t.account, t.generation);
  const { fetcher } = server([
    ack("created"),
    () => json(503, { error: "strategy-requests-unavailable" }),
    markerAck,
  ]);
  const partial = await runSave(client, t, { fetcher });
  assert.deepEqual(partial.marker, { kind: "uncertain" });
  const g = gate();
  const repair = markSave(client, t, {
    from: partial,
    fetcher,
    onSaved: async () => {
      const sentAt = generationTick();
      await g.opened;
      observeGeneration(client, t.account, uuid(), sentAt);
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  g.open();
  assert.equal((await repair).retired, true);
});
