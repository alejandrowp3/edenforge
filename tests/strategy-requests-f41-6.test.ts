import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { newStrategyCommandId } from "../src/features/strategy-requests/api.ts";
import {
  currentGeneration,
  generationInForce,
  generationStanding,
  generationTick,
  observeGeneration,
} from "../src/features/strategy-requests/generation.ts";
import {
  clearStrategyAccount,
  strategyDetailKey,
  strategyOverviewKey,
  strategyProposalsKey,
  strategySeenKey,
} from "../src/features/strategy-requests/keys.ts";
import { authorize } from "../src/features/strategy-requests/review-context.ts";
import {
  markSeen,
  type MarkerAnswer,
} from "../src/features/strategy-requests/seen-marker.ts";

// F41-6 (reopened): an earlier recovery generation's seen marker owns nothing
// from the moment any read of the account observes a new generation — whatever
// the cached overview or detail still say. Every answer here is delivered by
// the test, in the order the test chooses.

const G1 = "0190e7a0-0000-7000-8000-000000000001";
const G2 = "0190e7a0-0000-7000-8000-000000000002";
const G3 = "0190e7a0-0000-7000-8000-000000000003";
const A = "account-a";
const B = "account-b";
const requestId = "0190e7a0-0000-7000-8000-0000000000aa";
const proposal = (n: number, revision = 1, seenRevision = 0) => ({
  proposalId: `0190e7a0-0000-7000-8000-0000000000b${n}`,
  revision,
  seenRevision,
  state: "active" as const,
});

/** One account's screen: its cache, its session, and the markers it sent. */
function screen() {
  const client = new QueryClient();
  const sent: {
    account: string;
    generation: string;
    proposalId: string;
    commandId: string;
    revision: number;
    answer(value: MarkerAnswer): void;
  }[] = [];
  let expired = 0;
  let invalidations = 0;
  client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "invalidate")
      invalidations += 1;
  });
  /** A read of `account` sent now and answered in `generation` when called. */
  const read = (account: string) => {
    const sentAt = generationTick();
    return (generation: string) =>
      observeGeneration(client, account, generation, sentAt);
  };
  /** A complete read: sent and answered at once. */
  const observe = (account: string, generation: string) =>
    read(account)(generation);
  /** What the overview, the detail and a proposals list hold in the cache. */
  const cache = (account: string, generation: string, revision = 1) => {
    client.setQueryData(strategyOverviewKey(account), { generation });
    client.setQueryData(strategyDetailKey(account, requestId), { revision });
    client.setQueryData(strategyProposalsKey(account, requestId, "all"), {
      generation,
      revision,
    });
  };
  const mark = (
    account: string,
    generation: string,
    target: ReturnType<typeof proposal>,
    fresh = true,
  ) =>
    markSeen(
      client,
      {
        newId: newStrategyCommandId,
        expire: () => void (expired += 1),
        send: (command) =>
          new Promise<MarkerAnswer>((answer) =>
            sent.push({
              account,
              generation,
              proposalId: target.proposalId,
              ...command,
              answer,
            }),
          ),
      },
      account,
      requestId,
      generation,
      target,
      fresh,
    );
  return {
    client,
    sent,
    read,
    observe,
    cache,
    mark,
    get expired() {
      return expired;
    },
    get invalidations() {
      return invalidations;
    },
    entries: (account: string, generation: string) =>
      client.getQueryData<{ entries: Map<string, { state: string }> }>(
        strategySeenKey(account, generation),
      )?.entries,
  };
}

const late: [string, MarkerAnswer][] = [
  ["success", { ok: true }],
  ["401", { ok: false, status: 401, code: "unauthorized" }],
  ["403", { ok: false, status: 403, code: "forbidden" }],
];

for (const [name, answer] of late)
  test(`F41-6 cases 1, 3-5: overview still G1, a fresh proposals read observes G2, late G1 ${name} owns nothing`, async () => {
    const s = screen();
    s.observe(A, G1);
    s.cache(A, G1);
    const p = proposal(1);
    const marking = s.mark(A, G1, p);
    assert.equal(s.sent.length, 1);
    // The service is restored. One read of the proposals is answered in G2;
    // the overview and the detail in the cache are still the G1 copies.
    assert.equal(s.observe(A, G2), true);
    assert.equal(
      s.client.getQueryData<{ generation: string }>(strategyOverviewKey(A))
        ?.generation,
      G1,
      "(fixture) the cached overview still says G1",
    );
    assert.equal(s.entries(A, G1), undefined, "the G1 store is retired");
    const before = s.invalidations;
    s.sent[0].answer(answer);
    assert.equal(await marking, "retired");
    assert.equal(s.expired, 0, "the current session is not ended");
    assert.equal(s.invalidations, before, "nothing is read again");
    assert.equal(s.entries(A, G1), undefined, "nothing is recorded");
    assert.equal(currentGeneration(s.client, A), G2);
  });

test("F41-6 case 2: the detail is still the G1 copy; G2 was observed by another read", async () => {
  const s = screen();
  s.observe(A, G1);
  s.cache(A, G1, 4);
  const marking = s.mark(A, G1, proposal(1));
  // The overview and the proposals were read again in G2; the detail was not.
  s.observe(A, G2);
  s.client.setQueryData(strategyOverviewKey(A), { generation: G2 });
  s.sent[0].answer({ ok: false, status: 401, code: "unauthorized" });
  assert.equal(await marking, "retired");
  assert.equal(s.expired, 0);
  // And the reader authorizes nothing in G2 until the detail agrees.
  const source = { generation: G2, revision: 5 };
  const reader = {
    source,
    fresh: true,
    failed: false,
    fetching: false,
    overviewGeneration: G2,
    observedGeneration: currentGeneration(s.client, A),
    others: [source],
  };
  assert.deepEqual(authorize({ ...reader, detailRevision: 4 }), {
    ready: false,
    reason: "mismatch",
  });
  assert.deepEqual(authorize({ ...reader, detailRevision: 5 }), {
    ready: true,
    generation: G2,
    revision: 5,
  });
});

test("F41-6 case 6: an old read arriving out of order cannot revert the generation", async () => {
  const s = screen();
  s.observe(A, G1);
  s.cache(A, G1);
  const marking = s.mark(A, G1, proposal(1));
  // Two reads are sent; the later one is answered first, in G2.
  const slow = s.read(A);
  const quick = s.read(A);
  assert.equal(quick(G2), true);
  // The earlier read was answered before the restore and arrives now.
  assert.equal(slow(G1), false);
  assert.equal(currentGeneration(s.client, A), G2, "G2 stays in force");
  // Old work cannot recreate the retired generation's authority either.
  assert.equal(await s.mark(A, G1, proposal(2)), "retired");
  assert.equal(s.sent.length, 1, "nothing was sent for G1");
  assert.equal(s.entries(A, G1), undefined);
  assert.equal(currentGeneration(s.client, A), G2);
  s.sent[0].answer({ ok: false, status: 403, code: "forbidden" });
  assert.equal(await marking, "retired");
  assert.equal(s.expired, 0);
  // Any number of old answers later, a read sent now still decides.
  assert.equal(s.observe(A, G1), true, "ground truth from a later read wins");
  assert.equal(currentGeneration(s.client, A), G1);
});

test("F41-6 case 6: a cached response is not an observation", () => {
  const s = screen();
  s.observe(A, G2);
  // G1 copies sit in the cache (an older response written back).
  s.cache(A, G1);
  assert.equal(currentGeneration(s.client, A), G2);
  const source = { generation: G1, revision: 1 };
  assert.deepEqual(
    authorize({
      source,
      fresh: true,
      failed: false,
      fetching: false,
      detailRevision: 1,
      overviewGeneration: G1,
      observedGeneration: currentGeneration(s.client, A),
      others: [source],
    }),
    { ready: false, reason: "mismatch" },
    "reads that agree with each other on a retired generation authorize nothing",
  );
});

test("F41-6: overlapping reads that disagree leave no generation in force until a later read", async () => {
  const s = screen();
  // Nothing is known yet; two reads overlap across a restore.
  const first = s.read(A);
  const second = s.read(A);
  assert.equal(first(G1), true);
  const marking = s.mark(A, G1, proposal(1));
  // Neither generation is known to be the earlier one.
  assert.equal(second(G2), false);
  assert.equal(currentGeneration(s.client, A), null);
  assert.equal(s.entries(A, G1), undefined, "G1's work is retired at once");
  assert.equal(await s.mark(A, G1, proposal(2)), "retired");
  assert.equal(await s.mark(A, G2, proposal(2)), "retired");
  assert.equal(s.sent.length, 1, "no marker while nothing is in force");
  const source = { generation: G2, revision: 1 };
  assert.equal(
    authorize({
      source,
      fresh: true,
      failed: false,
      fetching: false,
      detailRevision: 1,
      overviewGeneration: G2,
      observedGeneration: currentGeneration(s.client, A),
      others: [source],
    }).ready,
    false,
  );
  s.sent[0].answer({ ok: false, status: 401, code: "unauthorized" });
  assert.equal(await marking, "retired");
  assert.equal(s.expired, 0);
  // More answers from the same overlap change nothing.
  assert.equal(first(G1), false);
  assert.equal(second(G2), false);
  assert.equal(currentGeneration(s.client, A), null);
  // A read sent afterwards settles it, and the loser never returns.
  const settled = s.read(A);
  const overlapping = s.read(A);
  assert.equal(settled(G2), true);
  assert.equal(overlapping(G1), false);
  assert.equal(currentGeneration(s.client, A), G2);
});

for (const status of [401, 403])
  test(`F41-6 case 7: a current-generation ${status} still ends the session`, async () => {
    const s = screen();
    s.observe(A, G1);
    s.cache(A, G1);
    const first = s.mark(A, G1, proposal(1));
    s.sent[0].answer({ ok: false, status, code: "unauthorized" });
    assert.equal(await first, "unauthorized");
    assert.equal(s.expired, 1, "in the first generation the account sees");
    // And in G2, after G1 was retired — including while the cached overview
    // has not caught up with it.
    s.observe(A, G2);
    const second = s.mark(A, G2, proposal(2));
    assert.equal(s.sent.length, 2);
    assert.equal(s.sent[1].generation, G2);
    s.sent[1].answer({ ok: false, status, code: "unauthorized" });
    assert.equal(await second, "unauthorized");
    assert.equal(s.expired, 2);
    assert.equal(s.entries(A, G2)?.get(proposal(2).proposalId)?.state, "done");
  });

test("F41-6 case 8: same-account navigation keeps one marker and its answer", async () => {
  const s = screen();
  s.observe(A, G1);
  s.cache(A, G1);
  const p = proposal(1);
  const marking = s.mark(A, G1, p);
  // Leaving and reopening the reader, with more reads of the same generation.
  s.observe(A, G1);
  assert.equal(await s.mark(A, G1, p), "sent");
  s.observe(A, G1);
  assert.equal(await s.mark(A, G1, p), "sent");
  assert.equal(s.sent.length, 1, "one command per proposal revision");
  const before = s.invalidations;
  s.sent[0].answer({ ok: true });
  assert.equal(await marking, "marked");
  assert.ok(s.invalidations > before, "the counts are read back");
  assert.equal(s.entries(A, G1)?.get(p.proposalId)?.state, "done");
  assert.equal(await s.mark(A, G1, p), "sent");
  assert.equal(s.expired, 0);
});

test("F41-6 case 9: A → B → A leaves nothing of the first session", async () => {
  const s = screen();
  s.observe(A, G1);
  s.cache(A, G1);
  const p = proposal(1);
  const first = s.mark(A, G1, p);
  // A read of A still on its way when the account changes.
  const stray = s.read(A);
  clearStrategyAccount(s.client, A);
  assert.equal(currentGeneration(s.client, A), undefined);
  s.observe(B, G1);
  assert.equal(currentGeneration(s.client, B), G1);
  assert.equal(
    currentGeneration(s.client, A),
    undefined,
    "B's reads say nothing about A",
  );
  clearStrategyAccount(s.client, B);
  // A signs in again, in the same generation, and marks for itself.
  s.observe(A, G1);
  s.cache(A, G1);
  const second = s.mark(A, G1, p);
  assert.equal(s.sent.length, 2);
  assert.notEqual(s.sent[0].commandId, s.sent[1].commandId);
  // The first session's late 401 lands in nobody's session.
  s.sent[0].answer({ ok: false, status: 401, code: "unauthorized" });
  assert.equal(await first, "retired");
  assert.equal(s.expired, 0);
  assert.equal(s.entries(A, G1)?.get(p.proposalId)?.state, "inflight");
  // Nor does its stray read move the new session's generation.
  assert.equal(stray(G1), true);
  assert.equal(currentGeneration(s.client, A), G1);
  s.sent[1].answer({ ok: true });
  assert.equal(await second, "marked");
  // The same across a restore: A in G1, B, then A again in G2.
  const third = s.mark(A, G1, proposal(2));
  clearStrategyAccount(s.client, A);
  s.observe(A, G2);
  s.sent[2].answer({ ok: false, status: 403, code: "forbidden" });
  assert.equal(await third, "retired");
  assert.equal(s.expired, 0);
  assert.equal(currentGeneration(s.client, A), G2);
});

test("F41-6 case 10: a fresh coherent G2 reader marks exactly the displayed revision, once", async () => {
  const s = screen();
  s.observe(A, G1);
  s.cache(A, G1);
  const shown = proposal(1, 3, 1);
  const g1 = s.mark(A, G1, shown);
  s.sent[0].answer({ ok: true });
  assert.equal(await g1, "marked");
  // Restored: the same proposal is unread again in G2.
  s.observe(A, G2);
  s.cache(A, G2);
  const source = { generation: G2, revision: 1 };
  const authority = authorize({
    source,
    fresh: true,
    failed: false,
    fetching: false,
    detailRevision: 1,
    overviewGeneration: G2,
    observedGeneration: currentGeneration(s.client, A),
    others: [source],
  });
  assert.equal(authority.ready, true);
  // Not fresh: nothing. Fresh: the revision on screen, under G2.
  assert.equal(await s.mark(A, G2, shown, false), "not-fresh");
  const marking = s.mark(A, G2, shown);
  assert.equal(await s.mark(A, G2, shown), "sent");
  assert.equal(s.sent.length, 2);
  assert.deepEqual(
    {
      generation: s.sent[1].generation,
      proposalId: s.sent[1].proposalId,
      revision: s.sent[1].revision,
    },
    { generation: G2, proposalId: shown.proposalId, revision: 3 },
  );
  assert.notEqual(s.sent[1].commandId, s.sent[0].commandId);
  s.sent[1].answer({ ok: true });
  assert.equal(await marking, "marked");
  // Monotonic: an older revision of the same proposal sends nothing.
  assert.equal(await s.mark(A, G2, proposal(1, 2, 1)), "newer-sent");
  assert.equal(await s.mark(A, G2, proposal(1, 3, 3)), "already-seen");
  assert.equal(s.sent.length, 2);
});

test("F41-6: receipt windows and deferrals are unchanged inside a generation", async () => {
  const s = screen();
  s.observe(A, G1);
  const p = proposal(1);
  // An unknown outcome keeps its identity for the retry.
  const lost = s.mark(A, G1, p);
  s.sent[0].answer({ ok: false });
  assert.equal(await lost, "unknown");
  assert.equal(s.entries(A, G1)?.get(p.proposalId)?.state, "retry");
  const again = s.mark(A, G1, p);
  assert.equal(s.sent[1].commandId, s.sent[0].commandId);
  // A quota refusal defers; nothing loops.
  s.sent[1].answer({ ok: false, status: 429, code: "quota-exceeded" });
  assert.equal(await again, "quota-exceeded");
  assert.equal(await s.mark(A, G1, p), "deferred");
  assert.equal(s.sent.length, 2);
  assert.equal(s.expired, 0);
});

test("F41-6: three generations — each change retires exactly the earlier work", async () => {
  const s = screen();
  s.observe(A, G1);
  const one = s.mark(A, G1, proposal(1));
  s.observe(A, G2);
  const two = s.mark(A, G2, proposal(1));
  s.observe(A, G3);
  const three = s.mark(A, G3, proposal(1));
  s.sent[1].answer({ ok: false, status: 401, code: "unauthorized" });
  s.sent[0].answer({ ok: false, status: 403, code: "forbidden" });
  assert.deepEqual(await Promise.all([one, two]), ["retired", "retired"]);
  assert.equal(s.expired, 0);
  s.sent[2].answer({ ok: true });
  assert.equal(await three, "marked");
  assert.equal(s.observe(A, G1), true);
  assert.equal(s.entries(A, G3), undefined);
});

/* ------------------------------------------------ F43-2: the ambiguity boundary */

const G4 = "0190e7a0-0000-7000-8000-000000000004";

test("F43-2: a new contender advances the boundary — a read sent before it cannot settle the ambiguity", () => {
  const s = screen();
  const a = s.read(A);
  const b = s.read(A);
  const c = s.read(A);
  assert.equal(a(G1), true);
  assert.equal(b(G2), false);
  assert.equal(currentGeneration(s.client, A), null);
  // Sent after the first ambiguity, before G3 is heard of.
  const d = s.read(A);
  assert.equal(c(G3), false);
  assert.equal(currentGeneration(s.client, A), null);
  // D overlapped the read that named G3: its older G2 snapshot settles nothing.
  assert.equal(d(G2), false);
  assert.equal(
    currentGeneration(s.client, A),
    null,
    "G2 is not put back in force",
  );
  // A read sent after the latest new contender does.
  assert.equal(s.observe(A, G3), true);
  assert.equal(currentGeneration(s.client, A), G3);
  // And the others are retired for good.
  assert.equal(a(G1), false);
  assert.equal(d(G2), false);
  assert.equal(currentGeneration(s.client, A), G3);
});

test("F43-2: answers naming known contenders do not move the boundary", () => {
  const s = screen();
  const a = s.read(A);
  const b = s.read(A);
  const a2 = s.read(A);
  const b2 = s.read(A);
  assert.equal(a(G1), true);
  assert.equal(b(G2), false);
  // Sent after the ambiguity was known.
  const later = s.read(A);
  // More overlapping answers, all naming generations already in contention.
  assert.equal(a2(G1), false);
  assert.equal(b2(G2), false);
  assert.equal(a(G1), false);
  assert.equal(currentGeneration(s.client, A), null);
  // They did not push the boundary past `later`: it still settles it.
  assert.equal(later(G2), true);
  assert.equal(currentGeneration(s.client, A), G2);
});

test("F43-2: every new contender moves the boundary once; recovery follows the last one", async () => {
  const s = screen();
  const a = s.read(A);
  const b = s.read(A);
  const c = s.read(A);
  const e = s.read(A);
  assert.equal(a(G1), true);
  const marking = s.mark(A, G1, proposal(1));
  assert.equal(b(G2), false);
  const afterG2 = s.read(A);
  assert.equal(c(G3), false);
  const afterG3 = s.read(A);
  assert.equal(e(G4), false);
  // Each of these overlapped a read that named a generation it could not know of.
  assert.equal(afterG2(G3), false);
  assert.equal(afterG3(G3), false);
  assert.equal(currentGeneration(s.client, A), null);
  // Generation-scoped work stays retired throughout, and nothing is sent.
  assert.equal(s.entries(A, G1), undefined);
  for (const g of [G1, G2, G3, G4])
    assert.equal(await s.mark(A, g, proposal(2)), "retired");
  assert.equal(s.sent.length, 1);
  s.sent[0].answer({ ok: false, status: 401, code: "unauthorized" });
  assert.equal(await marking, "retired");
  assert.equal(s.expired, 0);
  // The first read sent after the last new contender settles it.
  assert.equal(s.observe(A, G4), true);
  assert.equal(currentGeneration(s.client, A), G4);
  assert.equal(afterG3(G3), false);
  assert.equal(c(G3), false);
  assert.equal(currentGeneration(s.client, A), G4);
});

test("F43-2: G1/G2 ordering is unchanged", () => {
  const s = screen();
  s.observe(A, G1);
  const slow = s.read(A);
  const quick = s.read(A);
  assert.equal(quick(G2), true);
  assert.equal(slow(G1), false);
  assert.equal(currentGeneration(s.client, A), G2);
  // A single overlap at first knowledge, settled by the next read.
  const t = screen();
  const first = t.read(A);
  const second = t.read(A);
  assert.equal(first(G1), true);
  assert.equal(second(G2), false);
  assert.equal(t.observe(A, G2), true);
  assert.equal(first(G1), false);
  assert.equal(currentGeneration(t.client, A), G2);
});

/* ------------------------------------------------ F43-1: command authority at the moment of sending */

test("F43-1: a command may be sent, and its answer counts, only for the generation in force", () => {
  const s = screen();
  assert.equal(generationInForce(s.client, A, G1), false, "before any read");
  s.observe(A, G1);
  assert.equal(generationInForce(s.client, A, G1), true);
  // A cached overview that still says G1 changes nothing once G2 is observed.
  s.cache(A, G1);
  s.observe(A, G2);
  assert.equal(generationInForce(s.client, A, G1), false, "G1 is retired");
  assert.equal(generationInForce(s.client, A, G2), true);
  assert.equal(generationInForce(s.client, B, G2), false, "per account");
  clearStrategyAccount(s.client, A);
  assert.equal(
    generationInForce(s.client, A, G2),
    false,
    "gone with the account",
  );
});

test("F43-1 case 3: ambiguous generation authority permits no moderation", () => {
  const s = screen();
  const first = s.read(A);
  const second = s.read(A);
  first(G1);
  second(G2);
  assert.equal(currentGeneration(s.client, A), null);
  for (const g of [G1, G2])
    assert.equal(generationInForce(s.client, A, g), false, "nothing is sent");
  // Nor is a confirmation offered, even by reads that agree with each other.
  for (const g of [G1, G2]) {
    const source = { generation: g, revision: 7 };
    assert.deepEqual(
      authorize({
        source,
        fresh: true,
        failed: false,
        fetching: false,
        detailRevision: 7,
        overviewGeneration: g,
        observedGeneration: currentGeneration(s.client, A),
        others: [source],
      }),
      { ready: false, reason: "mismatch" },
    );
  }
  // A later read settles it; only that generation may send.
  s.observe(A, G2);
  assert.equal(generationInForce(s.client, A, G2), true);
  assert.equal(generationInForce(s.client, A, G1), false);
});

/* ------------------------------------------------ F43-3: standing of a result while it settles */

test("F43-3: a result reached in G1 is asked again after each read — in force, moved, or ambiguous", () => {
  const s = screen();
  assert.equal(
    generationStanding(s.client, A, G1),
    "ambiguous",
    "before any read",
  );
  s.observe(A, G1);
  assert.equal(generationStanding(s.client, A, G1), "in-force");
  // A read started by the settlement itself observes G2.
  s.observe(A, G2);
  assert.equal(generationStanding(s.client, A, G1), "moved");
  assert.equal(generationStanding(s.client, A, G2), "in-force");
  assert.equal(generationInForce(s.client, A, G1), false);
});

test("F43-3 case 6: ambiguous authority during settlement neither releases nor concludes", () => {
  const s = screen();
  // Reads sent together: the one that first establishes G1, one still on its
  // way, and the reads a settlement in G1 has already started.
  const first = s.read(A);
  const overlapping = s.read(A);
  const refresh = s.read(A);
  const refreshToo = s.read(A);
  first(G1);
  assert.equal(generationStanding(s.client, A, G1), "in-force");
  // The overlapping read is answered while the G1 result is settling, in a
  // generation never seen.
  overlapping(G2);
  assert.equal(generationStanding(s.client, A, G1), "ambiguous");
  assert.equal(generationStanding(s.client, A, G2), "ambiguous");
  assert.equal(generationInForce(s.client, A, G1), false, "no success");
  // The settlement's reads were sent before that: they settle nothing.
  assert.equal(refresh(G2), false);
  assert.equal(refreshToo(G1), false);
  assert.equal(generationStanding(s.client, A, G1), "ambiguous", "still held");
  assert.equal(generationStanding(s.client, A, G2), "ambiguous");
  // A sufficiently later read does; only then is the G1 result unattributable.
  s.observe(A, G2);
  assert.equal(generationStanding(s.client, A, G1), "moved");
  assert.equal(generationStanding(s.client, A, G2), "in-force");
  // Gone with the account: nothing is concluded for a session that ended.
  clearStrategyAccount(s.client, A);
  assert.equal(generationStanding(s.client, A, G2), "ambiguous");
});
