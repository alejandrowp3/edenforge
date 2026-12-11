"use client";

import {
  skipToken,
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
  generationTick,
  observeGeneration,
  type GenerationAuthority,
} from "./generation";
import {
  strategyContributorsKey,
  strategyGenerationKey,
  strategyProposalsKey,
} from "./keys";
import {
  requestContributorsSchema,
  requestProposalsSchema,
  reviewCommandResponseSchema,
  type ProposalFilter,
  type RequestProposal,
} from "./review-api";
import { markSeen, type MarkerAnswer } from "./seen-marker";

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
  const client = useQueryClient();
  const key = strategyProposalsKey(account, requestId, filter);
  const query = useInfiniteQuery({
    queryKey: key,
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ filter });
      if (pageParam) params.set("before", pageParam);
      const sentAt = generationTick();
      const page = requestProposalsSchema.parse(
        await getJson(
          account,
          `${endpoint}/${encodeURIComponent(requestId)}/proposals?${params}`,
          signal,
        ),
      );
      // The answer of a read, not a cached copy: it says which recovery
      // generation the service is in (generation.ts).
      if (!signal.aborted)
        observeGeneration(client, account, page.generation, sentAt);
      return page;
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
  const client = useQueryClient();
  const key = strategyContributorsKey(account, requestId);
  const query = useQuery({
    queryKey: key,
    enabled,
    queryFn: async ({ signal }) => {
      const sentAt = generationTick();
      const roster = requestContributorsSchema.parse(
        await getJson(
          account,
          `${endpoint}/${encodeURIComponent(requestId)}/contributors`,
          signal,
        ),
      );
      if (!signal.aborted)
        observeGeneration(client, account, roster.generation, sentAt);
      return roster;
    },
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
 * The recovery generation this account's reads have observed: `undefined`
 * before any read, `null` while overlapping reads disagree (generation.ts).
 */
export function useObservedGeneration(account: string) {
  const { data } = useQuery<GenerationAuthority | null>({
    queryKey: strategyGenerationKey(account),
    queryFn: skipToken,
    gcTime: Infinity,
    structuralSharing: false,
  });
  return data?.generation;
}

/** Sends the seen marker for a proposal revision on screen (seen-marker.ts). */
export function useSeenMarker(account: string) {
  const client = useQueryClient();
  const { expire } = useAccountSession();
  return useCallback(
    (
      requestId: string,
      generation: string,
      proposal: RequestProposal,
      fresh: boolean,
    ) => {
      const owner = account;
      const send = async (command: {
        commandId: string;
        revision: number;
      }): Promise<MarkerAnswer> => {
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
                  commandId: command.commandId,
                  operation: {
                    kind: "seen",
                    requestId,
                    proposalId: proposal.proposalId,
                    revision: command.revision,
                  },
                },
              }),
              signal: AbortSignal.timeout(timeoutMs),
            },
          );
          if (!response.ok) {
            const failure = await readFailure(response);
            // Refused before the service (F44-1): an unknown outcome, so the
            // marker keeps its identity for the next fresh read.
            if (failure.transport) return { ok: false };
            return { ok: false, status: failure.status, code: failure.code };
          }
          const result = reviewCommandResponseSchema.parse(
            await response.json(),
          );
          return result.commandId === command.commandId
            ? { ok: true }
            : { ok: false };
        } catch {
          return { ok: false };
        }
      };
      return markSeen(
        client,
        { send, expire, newId: newStrategyCommandId },
        owner,
        requestId,
        generation,
        proposal,
        fresh,
      );
    },
    [account, client, expire],
  );
}
