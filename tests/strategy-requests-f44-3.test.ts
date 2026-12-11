// PR 44 review R2, F44-3: only a known pre-service edge refusal (the firewall's
// 429 without the API's JSON body) answers a first attempt. Any other failed
// answer the API did not write — a 408, a proxy's HTML page, a malformed body —
// proves nothing about whether the command ran, so the identity is kept and a
// retry replays it. These drive the real command lifecycles with a scripted
// transport. The live edge answer was captured in the R4 firewall rehearsal
// (a JSON body whose `error` is an object, plus `x-vercel-mitigated: deny`) and
// is pinned below.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { newStrategyCommandId } from "../src/features/strategy-requests/api.ts";
import {
  ContributorError,
  contributorCommands,
  heldOf,
  intentFor,
  type Port,
  type Store,
  type Work,
} from "../src/features/strategy-requests/builder/contributor-commands.ts";
import {
  classifyOutcome,
  edgeRefusal,
  readCommandFailure,
} from "../src/features/strategy-requests/commands.ts";
import { contributorWorkKey } from "../src/features/strategy-requests/keys.ts";
import {
  holdSave,
  saveSlot,
  sendCopy,
  sendMarker,
  type SaveWork,
} from "../src/features/strategy-requests/save-client.ts";

const generation = randomUUID();
const requestId = randomUUID();
/** Ambiguous answers no service code wrote: none of them proves the outcome. */
const ambiguous = {
  "a body-less 408": () => new Response(null, { status: 408 }),
  "a proxy's HTML 404": () =>
    new Response("<html>Not Found</html>", { status: 404 }),
  "a proxy's HTML 403": () =>
    new Response("<html>Forbidden</html>", { status: 403 }),
  "a malformed 400": () => new Response("{", { status: 400 }),
};
const edge429 = () => new Response(null, { status: 429 });

async function decode(response: Response) {
  const failure = readCommandFailure(
    await response.json().catch(() => null),
    response.status,
  );
  return new ContributorError(
    failure.code,
    response.status,
    {},
    failure.transport,
  );
}

function contributorHarness(answers: (() => unknown)[]) {
  const map = new Map<string, Work | null>();
  const id = (key: readonly unknown[]) => JSON.stringify(key);
  const store: Store = {
    get: (key) => map.get(id(key)),
    set: (key, value) => void map.set(id(key), value),
    invalidate: async () => undefined,
  };
  const posts: string[] = [];
  const port: Port = {
    post: async (_account, command) => {
      posts.push(command.commandId);
      const next = answers.shift()!();
      if (next instanceof Error) throw next;
      return next as Awaited<ReturnType<Port["post"]>>;
    },
    read: async () => {
      throw new TypeError("Failed to fetch");
    },
  };
  const commands = contributorCommands({
    store,
    port,
    account: "acct-a",
    inScope: () => true,
    inSession: () => true,
    expire: () => undefined,
  });
  return { store, posts, commands };
}

const target = () => ({
  account: "acct-a",
  generation,
  requestId,
  proposalId: randomUUID(),
  revision: 2,
});
const scripted = (answers: (() => Response)[]) => {
  const ids: string[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    ids.push(body.commandId ?? body.command.commandId);
    return answers.shift()!();
  }) as unknown as typeof fetch;
  return { fetcher, ids };
};

test("F44-3 contract: only the known edge 429 answers a first attempt", () => {
  const edge = { status: 429, code: "rate-limited", transport: true };
  // 1. A first-attempt edge rate limit stays an honest refusal.
  assert.deepEqual(classifyOutcome(edge), {
    kind: "rejected",
    code: "rate-limited",
    review: false,
  });
  // 2. An edge-refused retry leaves the earlier attempt unresolved.
  assert.deepEqual(classifyOutcome(edge, true), {
    kind: "uncertain",
    refused: "rate-limited",
  });
  // 3, 4. Any other answer the service did not write proves nothing, first
  // attempt or not.
  for (const status of [400, 403, 404, 408, 409, 413, 451])
    for (const replay of [false, true])
      assert.equal(
        classifyOutcome(
          {
            status,
            code: readCommandFailure(null, status).code,
            transport: true,
          },
          replay,
        ).kind,
        "uncertain",
        `a body-less ${status} (replay: ${replay})`,
      );
  // 5. The service's own refusals keep their contract, first attempt or replay.
  for (const replay of [false, true]) {
    assert.deepEqual(
      classifyOutcome({ status: 429, code: "quota-exceeded" }, replay),
      { kind: "rejected", code: "quota-exceeded", review: false },
    );
    assert.deepEqual(
      classifyOutcome({ status: 409, code: "proposal-conflict" }, replay),
      { kind: "rejected", code: "proposal-conflict", review: false },
    );
    // 6. A retired generation still sends the owner back to review.
    assert.deepEqual(
      classifyOutcome({ status: 409, code: "stale-generation" }, replay),
      { kind: "rejected", code: "stale-generation", review: true },
    );
    assert.deepEqual(
      classifyOutcome({ status: 403, code: "forbidden" }, replay),
      {
        kind: "rejected",
        code: "forbidden",
        review: false,
      },
    );
  }
  assert.deepEqual(classifyOutcome({ status: 503, code: "unexpected" }), {
    kind: "uncertain",
  });
});

for (const [label, answer] of Object.entries(ambiguous)) {
  test(`F44-3 contributor: ${label} on the first attempt keeps the identity, and repeats do not mint new ones`, async () => {
    const proposalId = newStrategyCommandId();
    // One decoded refusal per attempt: the first send and two retries.
    const errors = [
      await decode(answer()),
      await decode(answer()),
      await decode(answer()),
    ];
    const h2 = contributorHarness(errors.map((e) => () => e));
    const intent = intentFor("withdraw", proposalId);
    const first = await h2.commands.run(intent, async () => ({
      generation,
      operation: {
        kind: "withdraw",
        requestId,
        proposalId,
        expectedRevision: 1,
      },
    }));
    assert.equal(first.status, "uncertain", "the outcome is unknown");
    const held = heldOf(h2.store.get(contributorWorkKey("acct-a")))?.commandId;
    assert.equal(held, h2.posts[0], "the first identity is held");
    for (let i = 0; i < 2; i++) {
      const again = await h2.commands.retry(intent);
      assert.equal(again.status, "uncertain");
    }
    assert.deepEqual(
      new Set(h2.posts),
      new Set([h2.posts[0]]),
      "every attempt carried the same identity",
    );
    assert.equal(
      heldOf(h2.store.get(contributorWorkKey("acct-a")))?.commandId,
      held,
    );
  });

  test(`F44-3 save copy: ${label} on the first attempt keeps the held copy command`, async () => {
    const w: SaveWork = { saves: new Map() };
    const t = target();
    const { fetcher, ids } = scripted([answer, answer, answer]);
    const held = holdSave(w, t);
    for (let i = 0; i < 3; i++) {
      const outcome = await sendCopy(w, holdSave(w, t), fetcher);
      assert.equal(outcome.kind, "uncertain");
      assert.equal(w.saves.get(saveSlot(t)), held, "still the same held save");
    }
    assert.deepEqual(new Set(ids), new Set([ids[0]]));
  });

  test(`F44-3 saved marker: ${label} on the first attempt keeps the marker identity`, async () => {
    const w: SaveWork = { saves: new Map() };
    const held = holdSave(w, target());
    held.saved = { teamId: randomUUID(), copy: "created" };
    const { fetcher, ids } = scripted([answer, answer, answer]);
    for (let i = 0; i < 3; i++)
      assert.equal((await sendMarker(w, held, fetcher)).kind, "uncertain");
    assert.ok(held.marker, "the marker identity is still held");
    assert.deepEqual(new Set(ids), new Set([held.marker.commandId]));
  });
}

test("F44-3: the edge 429 and the API's own refusals keep their outcomes on every path", async () => {
  // Contributor: first-attempt edge 429 is a refusal; an API refusal is definite.
  const p1 = newStrategyCommandId();
  const edge = contributorHarness(
    [await decode(edge429())].map((e) => () => e),
  );
  const refused = await edge.commands.run(
    intentFor("withdraw", p1),
    async () => ({
      generation,
      operation: {
        kind: "withdraw",
        requestId,
        proposalId: p1,
        expectedRevision: 1,
      },
    }),
  );
  assert.equal(refused.status === "rejected" && refused.code, "rate-limited");
  assert.equal(edge.store.get(contributorWorkKey("acct-a")), null);
  const p2 = newStrategyCommandId();
  const api = await decode(
    new Response(JSON.stringify({ error: "revision-conflict" }), {
      status: 409,
    }),
  );
  const answered = contributorHarness([() => api]);
  const rejected = await answered.commands.run(
    intentFor("withdraw", p2),
    async () => ({
      generation,
      operation: {
        kind: "withdraw",
        requestId,
        proposalId: p2,
        expectedRevision: 1,
      },
    }),
  );
  assert.equal(
    rejected.status === "rejected" && rejected.code,
    "revision-conflict",
  );
  // Save copy: the edge 429 refuses the first attempt and releases the slot.
  const w: SaveWork = { saves: new Map() };
  const t = target();
  assert.deepEqual(
    await sendCopy(w, holdSave(w, t), scripted([edge429]).fetcher),
    {
      kind: "refused",
      code: "rate-limited",
    },
  );
  assert.equal(w.saves.get(saveSlot(t)), undefined);
  // Save copy: a service refusal is definitive; another account's session is a session outcome.
  const json = (status: number, error: string) => () =>
    new Response(JSON.stringify({ error }), { status });
  const w2: SaveWork = { saves: new Map() };
  assert.deepEqual(
    await sendCopy(
      w2,
      holdSave(w2, target()),
      scripted([json(409, "stale-generation")]).fetcher,
    ),
    { kind: "generation-changed" },
  );
  assert.deepEqual(
    await sendCopy(
      w2,
      holdSave(w2, target()),
      scripted([json(403, "forbidden")]).fetcher,
    ),
    { kind: "session", status: 403 },
  );
});

test("F44-3: the edge 429 observed on a live Vercel rate-limit rule is an edge refusal", () => {
  // Captured from the disposable rehearsal project (R4); the id is synthetic.
  const observed = {
    error: { code: "429", message: "Too Many Requests", id: "iad1::synthetic" },
  };
  const failure = readCommandFailure(observed, 429);
  assert.deepEqual(failure, { code: "rate-limited", transport: true });
  assert.equal(edgeRefusal(failure), true);
  assert.deepEqual(classifyOutcome({ status: 429, ...failure }), {
    kind: "rejected",
    code: "rate-limited",
    review: false,
  });
  assert.deepEqual(classifyOutcome({ status: 429, ...failure }, true), {
    kind: "uncertain",
    refused: "rate-limited",
  });
  // The same shape with any other status is not the firewall's refusal.
  assert.equal(edgeRefusal(readCommandFailure(observed, 403)), false);
});
