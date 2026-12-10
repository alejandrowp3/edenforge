import type { QueryClient } from "@tanstack/react-query";
import { currentGeneration } from "./generation.ts";
import {
  strategyDetailKey,
  strategyOverviewKey,
  strategyProposalsKey,
  strategySeenKey,
} from "./keys.ts";
import {
  seenDecision,
  settleSeen,
  type SeenEntry,
  type SeenTarget,
} from "./seen.ts";

// One seen marker, from the decision to send it to what its answer may touch.
// The transport and the session are handed in, so the ownership rules can be
// exercised with answers delivered in any order.

export type MarkerAnswer = Parameters<typeof settleSeen>[1];

export type MarkerIO = {
  /** Sends the marker. Resolves with the server's answer; never rejects. */
  send(command: { commandId: string; revision: number }): Promise<MarkerAnswer>;
  /** Ends the current session. */
  expire(): void;
  newId(): string;
};

/**
 * The marker entries of one account in one recovery generation. They live in
 * the account's private query cache, so the account lifecycle owns them:
 * `clearStrategyAccount` (sign-out, account switch, expiry) removes them with
 * everything else the account read, and a store found in the cache later is a
 * new one. A late answer checks that its own store is still the cached one
 * before it records anything or touches a query, so it can never write into a
 * replacement session — including the same account signed in again.
 *
 * A store exists only for the generation in force (`generation.ts`). Observing
 * another generation removes it, and nothing here can make one for a
 * generation that is not in force: an earlier generation's work can neither
 * outlive the change nor bring its own authority back.
 */
type SeenStore = { entries: Map<string, SeenEntry> };

function seenStore(client: QueryClient, account: string, generation: string) {
  if (currentGeneration(client, account) !== generation) return undefined;
  const key = strategySeenKey(account, generation);
  const found = client.getQueryData<SeenStore>(key);
  if (found) return found;
  const store: SeenStore = { entries: new Map() };
  // Never collected while the account is signed in; only its lifecycle drops it.
  client.setQueryDefaults(key, { gcTime: Infinity });
  client.setQueryData(key, store);
  return store;
}

export async function markSeen(
  client: QueryClient,
  io: MarkerIO,
  owner: string,
  requestId: string,
  generation: string,
  proposal: SeenTarget,
  fresh: boolean,
) {
  const key = strategySeenKey(owner, generation);
  const store = seenStore(client, owner, generation);
  // Not the generation in force: nothing is sent on its behalf.
  if (!store) return "retired";
  const decision = seenDecision(
    store.entries.get(proposal.proposalId),
    proposal,
    fresh,
    io.newId,
  );
  if (!decision.send) return decision.reason;
  const sent: SeenEntry = {
    revision: decision.revision,
    commandId: decision.commandId,
    state: "inflight",
  };
  store.entries.set(proposal.proposalId, sent);
  /**
   * Still the store this marker was sent from, still its entry, and still the
   * generation in force. The generation is the one the account's reads have
   * observed, not what a cached overview says: a marker from an earlier
   * generation owns nothing from the moment any read shows the service has
   * moved on, whether or not the rest of the screen has caught up.
   */
  const owned = () =>
    client.getQueryData<SeenStore>(key) === store &&
    store.entries.get(proposal.proposalId) === sent &&
    currentGeneration(client, owner) === generation;
  let answer: MarkerAnswer;
  try {
    answer = await io.send({
      commandId: decision.commandId,
      revision: decision.revision,
    });
  } catch {
    answer = { ok: false };
  }
  // Retired with its account or generation: nothing is recorded or read, and
  // its refusal says nothing about the session that is current now.
  if (!owned()) return "retired";
  store.entries.set(proposal.proposalId, settleSeen(sent, answer));
  if (!answer.ok) {
    if (answer.status === 401 || answer.status === 403) io.expire();
    return answer.code ?? "unknown";
  }
  // The unread arithmetic is the server's: read it back rather than
  // computing it here. Moving the counts is all a marker changes.
  await Promise.all([
    client.invalidateQueries({
      queryKey: strategyProposalsKey(owner, requestId, "all").slice(0, 4),
    }),
    client.invalidateQueries({
      queryKey: strategyDetailKey(owner, requestId),
    }),
    client.invalidateQueries({ queryKey: strategyOverviewKey(owner) }),
  ]);
  return "marked";
}
