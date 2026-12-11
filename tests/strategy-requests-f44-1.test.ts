// PR 44 review R1, F44-1: a firewall refusal (a 429 with no API body) of a
// *retry* answers only that transport attempt. It must not release the
// identity of an earlier attempt whose outcome is unknown. These drive the
// real command lifecycles with a scripted transport.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { newStrategyCommandId } from "../src/features/strategy-requests/api.ts";
import {
  ContributorError,
  contributorCommands,
  heldOf,
  intentFor,
  type Operation,
  type Port,
  type Store,
  type Work,
} from "../src/features/strategy-requests/builder/contributor-commands.ts";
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
/** What the Vercel firewall sends: the status, and no API JSON. */
const edge429 = () => new Response(null, { status: 429 });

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

/** The contributor client's own decoding of a failed answer. */
async function decode(response: Response) {
  const { readCommandFailure } =
    await import("../src/features/strategy-requests/commands.ts");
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

test("F44-1 contributor: an edge 429 on the retry keeps the unresolved identity", async () => {
  const proposalId = newStrategyCommandId();
  const op: Operation = {
    kind: "withdraw",
    requestId,
    proposalId,
    expectedRevision: 1,
  };
  const refused = await decode(edge429());
  const h = contributorHarness([
    () => new TypeError("Failed to fetch"), // committed, response lost
    () => refused, // the retry never reaches the server
  ]);
  const intent = intentFor("withdraw", proposalId);
  const first = await h.commands.run(intent, async () => ({
    generation,
    operation: op,
  }));
  assert.equal(first.status, "uncertain");
  const retried = await h.commands.retry(intent);
  assert.equal(h.posts[0], h.posts[1], "the retry sent the same identity");
  assert.equal(
    retried.status,
    "uncertain",
    "a refused retry proves nothing about the first attempt",
  );
  assert.equal(
    heldOf(h.store.get(contributorWorkKey("acct-a")))?.commandId,
    h.posts[0],
    "the exact identity is still held",
  );
  assert.match(
    retried.status === "uncertain" ? retried.message : "",
    /Too many attempts/,
  );
});

test("F44-1 contributor: an edge 429 on the first attempt is an honest rate limit", async () => {
  const proposalId = newStrategyCommandId();
  const refused = await decode(edge429());
  const h = contributorHarness([() => refused]);
  const outcome = await h.commands.run(
    intentFor("withdraw", proposalId),
    async () => ({
      generation,
      operation: {
        kind: "withdraw",
        requestId,
        proposalId,
        expectedRevision: 1,
      },
    }),
  );
  assert.equal(outcome.status, "rejected");
  assert.equal(outcome.status === "rejected" && outcome.code, "rate-limited");
  assert.equal(h.store.get(contributorWorkKey("acct-a")), null);
});

test("F44-1 contributor: an API 429 is still the server's definite answer", async () => {
  const proposalId = newStrategyCommandId();
  const api429 = await decode(
    new Response(JSON.stringify({ error: "quota-exceeded" }), { status: 429 }),
  );
  const h = contributorHarness([
    () => new TypeError("Failed to fetch"),
    () => api429,
  ]);
  const intent = intentFor("withdraw", proposalId);
  await h.commands.run(intent, async () => ({
    generation,
    operation: { kind: "withdraw", requestId, proposalId, expectedRevision: 1 },
  }));
  const retried = await h.commands.retry(intent);
  assert.equal(retried.status, "rejected");
  assert.equal(retried.status === "rejected" && retried.code, "quota-exceeded");
});

const target = () => ({
  account: "acct-a",
  generation,
  requestId,
  proposalId: randomUUID(),
  revision: 2,
});
const scripted = (answers: (() => Response | "network")[]) => {
  const ids: string[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    ids.push(body.commandId ?? body.command.commandId);
    const next = answers.shift()!();
    if (next === "network") throw new TypeError("network");
    return next;
  }) as unknown as typeof fetch;
  return { fetcher, ids };
};

test("F44-1 save copy: an edge 429 on the retry keeps the held copy command", async () => {
  const w: SaveWork = { saves: new Map() };
  const t = target();
  const { fetcher, ids } = scripted([() => "network", edge429]);
  const held = holdSave(w, t);
  assert.equal((await sendCopy(w, held, fetcher)).kind, "uncertain");
  const again = await sendCopy(w, holdSave(w, t), fetcher);
  assert.equal(again.kind, "uncertain");
  assert.equal(w.saves.get(saveSlot(t)), held, "still held");
  assert.equal(ids[0], ids[1]);
});

test("F44-1 save copy: an edge 429 on the first attempt says rate limited", async () => {
  const w: SaveWork = { saves: new Map() };
  const { fetcher } = scripted([edge429]);
  const outcome = await sendCopy(w, holdSave(w, target()), fetcher);
  assert.deepEqual(outcome, { kind: "refused", code: "rate-limited" });
});

test("F44-1 saved marker: an edge 429 on the retry keeps the marker identity", async () => {
  const w: SaveWork = { saves: new Map() };
  const held = holdSave(w, target());
  held.saved = { teamId: randomUUID(), copy: "created" };
  const { fetcher, ids } = scripted([() => "network", edge429]);
  assert.equal((await sendMarker(w, held, fetcher)).kind, "uncertain");
  const first = held.marker?.commandId;
  assert.equal((await sendMarker(w, held, fetcher)).kind, "uncertain");
  assert.equal(held.marker?.commandId, first, "same marker identity");
  assert.equal(ids[0], ids[1]);
});

test("F44-1 saved marker: an edge 429 on the first attempt says rate limited", async () => {
  const w: SaveWork = { saves: new Map() };
  const held = holdSave(w, target());
  held.saved = { teamId: randomUUID(), copy: "created" };
  const { fetcher } = scripted([edge429]);
  assert.deepEqual(await sendMarker(w, held, fetcher), {
    kind: "refused",
    code: "rate-limited",
  });
  assert.equal(held.marker, undefined);
});

test("F44-1: only the API's own JSON refusal is the service's answer", async () => {
  const { readCommandFailure, classifyOutcome } =
    await import("../src/features/strategy-requests/commands.ts");
  assert.deepEqual(readCommandFailure(null, 429), {
    code: "rate-limited",
    transport: true,
  });
  assert.deepEqual(readCommandFailure("<html>", 403), {
    code: "unexpected",
    transport: true,
  });
  assert.deepEqual(readCommandFailure({ error: "quota-exceeded" }, 429), {
    code: "quota-exceeded",
    transport: false,
  });
  assert.deepEqual(readCommandFailure({ error: 7 }, 400), {
    code: "unexpected",
    transport: true,
  });
  const edge = { status: 429, code: "rate-limited", transport: true };
  assert.equal(classifyOutcome(edge).kind, "rejected");
  assert.deepEqual(classifyOutcome(edge, true), {
    kind: "uncertain",
    refused: "rate-limited",
  });
  // The service's own refusal of a replay is still definite.
  assert.equal(
    classifyOutcome({ status: 429, code: "quota-exceeded" }, true).kind,
    "rejected",
  );
});
