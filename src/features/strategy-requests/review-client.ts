"use client";

import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { useAccountSession } from "../account/account";
import { accountHeader } from "../collection/cloud-model";
import { newStrategyCommandId } from "./api";
import {
  StrategyError,
  isDefinitiveRefusal,
  isSessionFailure,
  readFailure,
} from "./client";
import {
  strategyContributorsKey,
  strategyDetailKey,
  strategyOverviewKey,
  strategyProposalsKey,
  strategySeenKey,
} from "./keys";
import {
  requestContributorsSchema,
  requestProposalsSchema,
  reviewCommandResponseSchema,
  type ProposalFilter,
  type RequestProposal,
} from "./review-api";
import { seenDecision, settleSeen, type SeenEntry } from "./seen";

// The requester's review reads (P4 endpoints) and the `seen` marker. Hide,
// restore, block and unblock are not here: they move the request revision, so
// they go through the requester's single command slot in client.ts.

const endpoint = "/api/strategy-requests";
const timeoutMs = 20_000;

async function getJson(account: string, url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    cache: "no-store",
    headers: { [accountHeader]: account },
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  });
  if (!response.ok) throw await readFailure(response);
  return (await response.json()) as unknown;
}

/** A read this account may no longer make is retired, not kept on screen. */
function useRetired(active: boolean, error: unknown, key: readonly unknown[]) {
  const client = useQueryClient();
  const { expire } = useAccountSession();
  const gone = active && isDefinitiveRefusal(error);
  useEffect(() => {
    if (active && isSessionFailure(error)) expire();
  }, [active, error, expire]);
  useEffect(() => {
    if (gone) client.removeQueries({ queryKey: key, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, client, JSON.stringify(key)]);
  return gone;
}

/**
 * One filter of a request's proposals, 40 per page, newest first. Withdrawn
 * proposals never reach a screen: their content is a tombstone, and D-P9-04
 * removes them from the list and the reader.
 */
export function useRequestProposals(
  account: string,
  requestId: string,
  filter: ProposalFilter,
  enabled = true,
) {
  const key = strategyProposalsKey(account, requestId, filter);
  const query = useInfiniteQuery({
    queryKey: key,
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ filter });
      if (pageParam) params.set("before", pageParam);
      return requestProposalsSchema.parse(
        await getJson(
          account,
          `${endpoint}/${encodeURIComponent(requestId)}/proposals?${params}`,
          signal,
        ),
      );
    },
    getNextPageParam: (page) => page.nextBefore,
    staleTime: 15_000,
    retry: false,
  });
  const gone = useRetired(enabled, query.error, key);
  const pages = gone ? [] : (query.data?.pages ?? []);
  const proposals = pages
    .flatMap((page) => page.proposals)
    .filter((p) => p.state === "active");
  return {
    proposals,
    first: pages[0],
    /** Each page's own read: the request revision and generation it was taken at. */
    contexts: pages.map((page) => ({
      generation: page.generation,
      revision: page.revision,
    })),
    /** A proposal together with the read that delivered it. */
    find: (proposalId: string) => {
      for (const page of pages) {
        const proposal = page.proposals.find(
          (p) => p.proposalId === proposalId && p.state === "active",
        );
        if (proposal)
          return {
            proposal,
            context: { generation: page.generation, revision: page.revision },
          };
      }
      return undefined;
    },
    status: !enabled
      ? ("disabled" as const)
      : gone
        ? ("unavailable" as const)
        : query.data
          ? ("ready" as const)
          : query.isPending
            ? ("loading" as const)
            : ("failed" as const),
    stale: !!query.data && !!query.error && !gone,
    error: query.error instanceof StrategyError ? query.error : undefined,
    /** When the last successful read finished; a reader only trusts a fresh one. */
    updatedAt: query.dataUpdatedAt,
    fetching: query.isFetching,
    hasMore: !!query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    refetch: () => query.refetch(),
  };
}

/** The roster: handles, the aliases they used, and who is blocked. */
export function useRequestContributors(
  account: string,
  requestId: string,
  enabled = true,
) {
  const key = strategyContributorsKey(account, requestId);
  const query = useQuery({
    queryKey: key,
    enabled,
    queryFn: async ({ signal }) =>
      requestContributorsSchema.parse(
        await getJson(
          account,
          `${endpoint}/${encodeURIComponent(requestId)}/contributors`,
          signal,
        ),
      ),
    staleTime: 15_000,
    retry: false,
  });
  const gone = useRetired(enabled, query.error, key);
  return {
    contributors: gone ? undefined : query.data?.contributors,
    /** The request revision and generation this roster was read at. */
    context:
      gone || !query.data
        ? undefined
        : {
            generation: query.data.generation,
            revision: query.data.revision,
          },
    stale: !!query.data && !!query.error && !gone,
    fetching: query.isFetching,
    updatedAt: query.dataUpdatedAt,
    refetch: () => query.refetch(),
    status: gone
      ? ("unavailable" as const)
      : query.data
        ? ("ready" as const)
        : query.isPending
          ? ("loading" as const)
          : ("failed" as const),
    error: query.error instanceof StrategyError ? query.error : undefined,
  };
}

/**
 * The marker entries of one account in one recovery generation. They live in
 * the account's private query cache, so the account lifecycle owns them:
 * `clearStrategyAccount` (sign-out, account switch, expiry) removes them with
 * everything else the account read, and a store found in the cache later is a
 * new one. A late answer checks that its own store is still the cached one
 * before it records anything or touches a query, so it can never write into a
 * replacement session — including the same account signed in again.
 */
type SeenStore = { entries: Map<string, SeenEntry> };

function seenStore(
  client: ReturnType<typeof useQueryClient>,
  account: string,
  generation: string,
) {
  const key = strategySeenKey(account, generation);
  const found = client.getQueryData<SeenStore>(key);
  if (found) return found;
  // A new generation retires every earlier one's store: their identities can
  // no longer commit, and their late answers must find nothing to own.
  client.removeQueries({
    queryKey: strategySeenKey(account, generation).slice(0, 3),
    predicate: (query) => query.queryKey[3] !== generation,
  });
  const store: SeenStore = { entries: new Map() };
  // Never collected while the account is signed in; only its lifecycle drops it.
  client.setQueryDefaults(key, { gcTime: Infinity });
  client.setQueryData(key, store);
  return store;
}

export function useSeenMarker(account: string) {
  const client = useQueryClient();
  const { expire } = useAccountSession();
  return useCallback(
    async (
      requestId: string,
      generation: string,
      proposal: RequestProposal,
      fresh: boolean,
    ) => {
      const owner = account;
      const key = strategySeenKey(owner, generation);
      const store = seenStore(client, owner, generation);
      const decision = seenDecision(
        store.entries.get(proposal.proposalId),
        proposal,
        fresh,
        newStrategyCommandId,
      );
      if (!decision.send) return decision.reason;
      const sent: SeenEntry = {
        revision: decision.revision,
        commandId: decision.commandId,
        state: "inflight",
      };
      store.entries.set(proposal.proposalId, sent);
      /**
       * Still the store this marker was sent from, still its entry, and still
       * the generation the account's overview is in: a marker from an earlier
       * generation owns nothing once the service has moved on.
       */
      const owned = () =>
        client.getQueryData<SeenStore>(key) === store &&
        store.entries.get(proposal.proposalId) === sent &&
        client.getQueryData<{ generation: string }>(strategyOverviewKey(owner))
          ?.generation === generation;
      let answer: Parameters<typeof settleSeen>[1];
      try {
        const response = await fetch(
          `${endpoint}/${encodeURIComponent(requestId)}/moderation`,
          {
            method: "POST",
            cache: "no-store",
            headers: {
              [accountHeader]: owner,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              action: "command",
              command: {
                generation,
                commandId: decision.commandId,
                operation: {
                  kind: "seen",
                  requestId,
                  proposalId: proposal.proposalId,
                  revision: decision.revision,
                },
              },
            }),
            signal: AbortSignal.timeout(timeoutMs),
          },
        );
        if (!response.ok) {
          const failure = await readFailure(response);
          answer = { ok: false, status: failure.status, code: failure.code };
        } else {
          const result = reviewCommandResponseSchema.parse(
            await response.json(),
          );
          answer =
            result.commandId === decision.commandId
              ? { ok: true }
              : { ok: false };
        }
      } catch {
        answer = { ok: false };
      }
      // Retired with its account or generation: nothing is recorded or read.
      if (!owned()) return "retired";
      store.entries.set(proposal.proposalId, settleSeen(sent, answer));
      if (!answer.ok) {
        if (answer.status === 401 || answer.status === 403) expire();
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
    },
    [account, client, expire],
  );
}
