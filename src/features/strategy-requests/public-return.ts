import { readRequestToken, requestLinkFor } from "./public-request.ts";

/**
 * Signing in leaves the page. The link being viewed is remembered for the way back so the visitor lands on the same
 * request without anyone putting a capability in a query string or in the sign-in return address. It is the same bearer
 * the visitor already holds in the address bar, kept only in this tab's session storage for a short time. Returning
 * restores the page and nothing else: it never contributes, submits or sends private collection data.
 */
export const requestReturnKey = "edenforge-request-return";
const ttlMs = 30 * 60 * 1000;

export function rememberRequestReturn(
  storage: Pick<Storage, "setItem">,
  token: string,
  now = Date.now(),
) {
  if (!readRequestToken("#r=" + token)) return;
  try {
    storage.setItem(requestReturnKey, JSON.stringify({ token, at: now }));
  } catch {
    /* Without it, the visitor reopens the link after signing in. */
  }
}

export function readRequestReturn(
  storage: Pick<Storage, "getItem">,
  now = Date.now(),
): string | null {
  try {
    const raw = storage.getItem(requestReturnKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    return typeof value.token === "string" &&
      typeof value.at === "number" &&
      now - value.at >= 0 &&
      now - value.at <= ttlMs &&
      readRequestToken("#r=" + value.token)
      ? value.token
      : null;
  } catch {
    return null;
  }
}

export function clearRequestReturn(storage: Pick<Storage, "removeItem">) {
  try {
    storage.removeItem(requestReturnKey);
  } catch {
    /* Nothing to clear. */
  }
}

/** Where sign-in sends the visitor back to: the capability returns as a fragment, which never reaches a server. */
export function requestReturnDestination(
  storage: Pick<Storage, "getItem">,
  now = Date.now(),
): string | null {
  const token = readRequestReturn(storage, now);
  return token ? requestLinkFor(token) : null;
}
