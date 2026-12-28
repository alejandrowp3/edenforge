import type { QueryClient } from "@tanstack/react-query";

/**
 * Account-scoped cache keys. Every private Strategy Requests read lives under
 * the owner's account id, so a guest and two signed-in accounts can never share
 * a cache entry, and clearing one account leaves the others untouched.
 */
export const strategyPrivateKey = (account: string) =>
  ["private-strategy-requests", account] as const;
export const strategyOverviewKey = (account: string) =>
  [...strategyPrivateKey(account), "overview"] as const;
export const strategyDetailKey = (account: string, requestId: string) =>
  [...strategyPrivateKey(account), "detail", requestId] as const;
/** The requester's proposals of one request, per filter (P9a). */
export const strategyProposalsKey = (
  account: string,
  requestId: string,
  filter: "all" | "new" | "hidden",
) => [...strategyPrivateKey(account), "proposals", requestId, filter] as const;
/** The requester's contributor roster of one request: handles, aliases, blocks. */
export const strategyContributorsKey = (account: string, requestId: string) =>
  [...strategyPrivateKey(account), "contributors", requestId] as const;
/** The requester's seen-marker entries for one recovery generation. Never persisted. */
export const strategySeenKey = (account: string, generation: string) =>
  [...strategyPrivateKey(account), "seen-markers", generation] as const;
/**
 * The recovery generation this account's reads have observed (generation.ts).
 * Never persisted.
 */
export const strategyGenerationKey = (account: string) =>
  [...strategyPrivateKey(account), "generation"] as const;
/** Command state: in flight, rejected or of unknown outcome. Never persisted. */
export const strategyWorkKey = (account: string) =>
  [...strategyPrivateKey(account), "work"] as const;

/** What the owner typed in the New request form, kept while the page stays open. Never persisted. */
export const strategyNewRequestKey = (account: string) =>
  [...strategyPrivateKey(account), "new-request"] as const;

/** The contributor's command slot (P7): in flight, preparing or of unknown outcome. Never persisted. */
export const contributorWorkKey = (account: string) =>
  [...strategyPrivateKey(account), "contribution-work"] as const;
export const contributionsKey = (account: string) =>
  [...strategyPrivateKey(account), "contributions"] as const;
export const contributionKey = (account: string, proposalId: string) =>
  [...strategyPrivateKey(account), "contribution", proposalId] as const;
/**
 * The read an open editor was built from. Kept apart from the proposal's own
 * entry, which a saved command refreshes, so a save never swaps the editor's
 * base underneath it; only the author's "Load the latest version" reads it again.
 */
export const contributionEditKey = (account: string, proposalId: string) =>
  [...strategyPrivateKey(account), "contribution-edit", proposalId] as const;

/** The prefix every private entry shares, used to drop another account's state. */
export const strategyPrivateRoot = "private-strategy-requests";

/**
 * Drops every private Strategy Requests entry of one account and stops any
 * command still in flight for it. The account lifecycle owns this call: the
 * navigation badge reads the private overview without the workspace being
 * mounted, so cleanup must not depend on a component still being on screen.
 */
export function clearStrategyAccount(client: QueryClient, account: string) {
  const key = strategyPrivateKey(account);
  // Requester and contributor commands alike: a generation read, a POST or a
  // reconciliation still running for this account stops here. Stopping the
  // browser's request is not a rollback on the server; the slot is simply gone
  // with the account, so no late answer can land in another session.
  for (const work of [strategyWorkKey(account), contributorWorkKey(account)])
    client
      .getQueryData<{ controller?: AbortController }>(work)
      ?.controller?.abort();
  void client.cancelQueries({ queryKey: key });
  client.removeQueries({ queryKey: key });
}
/**
 * Save to my teams (P9b): the copy and marker commands of this account, in one
 * recovery generation, whose outcome is not settled yet, so a retry repeats the
 * same command. Never persisted. Registered in `generationScoped`
 * (`generation.ts`), so an observed change of generation retires it.
 */
export const strategySaveKey = (account: string, generation: string) =>
  [...strategyPrivateKey(account), "save-work", generation] as const;
