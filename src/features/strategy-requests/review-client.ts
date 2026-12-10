"use client";

import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useAccountSession } from "../account/account";
import { accountHeader } from "../collection/cloud-model";
import { newStrategyCommandId } from "./api";
import {
  StrategyError,
  isDefinitiveRefusal,
  isSessionFailure,
  readFailure,
} from "./client";
import { canRetryCommand } from "./commands";
import {
  strategyContributorsKey,
  strategyDetailKey,
  strategyOverviewKey,
  strategyProposalsKey,
} from "./keys";
import {
  requestContributorsSchema,
  requestProposalsSchema,
  reviewCommandResponseSchema,
  type ProposalFilter,
  type RequestProposal,
} from "./review-api";
import { seenDecision, type SeenEntry } from "./seen";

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
 * Marks the revision a requester was shown as seen. Entries are per account
 * and proposal, kept for the page's lifetime: a remount, a re-render or a
 * background read finds them and sends nothing again.
 */
const seenEntries = new Map<string, SeenEntry>();

export function useSeenMarker(account: string) {
  const client = useQueryClient();
  // The account this reader serves right now. A late answer for another one
  // changes no cache and no entry of the session that replaced it.
  const scope = useRef(account);
  useLayoutEffect(() => {
    scope.current = account;
  }, [account]);

  return useCallback(
    async (
      requestId: string,
      generation: string,
      proposal: RequestProposal,
      fresh: boolean,
    ) => {
      const owner = account;
      const entryKey = `${owner}|${proposal.proposalId}`;
      const decision = seenDecision(
        seenEntries.get(entryKey),
        proposal,
        fresh,
        newStrategyCommandId,
        (id) => canRetryCommand(id),
      );
      if (!decision.send) return decision.reason;
      const entry: SeenEntry = {
        revision: decision.revision,
        commandId: decision.commandId,
        state: "inflight",
      };
      seenEntries.set(entryKey, entry);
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
        if (!response.ok) throw await readFailure(response);
        const result = reviewCommandResponseSchema.parse(await response.json());
        if (result.commandId !== decision.commandId)
          throw new Error("unmatched-receipt");
        entry.state = "done";
        if (scope.current !== owner) return "left";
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
      } catch (error) {
        // A named refusal settles this revision (quota, receipt capacity, a
        // proposal that moved or left): the unread state simply stays as the
        // server reports it. Anything else may have committed, so the same
        // identity is kept for the next time this proposal is opened.
        entry.state =
          error instanceof StrategyError && error.status < 500
            ? "done"
            : "retry";
        return entry.state === "done" ? "refused" : "unknown";
      }
    },
    [account, client],
  );
}
