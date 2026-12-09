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
/** Command state: in flight, rejected or of unknown outcome. Never persisted. */
export const strategyWorkKey = (account: string) =>
  [...strategyPrivateKey(account), "work"] as const;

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
  client
    .getQueryData<{ controller?: AbortController }>(strategyWorkKey(account))
    ?.controller?.abort();
  void client.cancelQueries({ queryKey: key });
  client.removeQueries({ queryKey: key });
}
