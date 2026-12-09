import { readRequestToken, requestFragment } from "./api.ts";
import {
  clearRequestReturn,
  clearRequestWelcome,
  requestReturnKey,
  requestWelcomeKey,
  sessionStore,
} from "./session-marker.ts";

// The storage half has no dependencies, so the instrumentation hook can use it before zod is configured.
export {
  clearRequestReturn,
  clearRequestWelcome,
  requestReturnKey,
  requestWelcomeKey,
  sessionStore,
};

/** Where the way back leads: the capability returns as a fragment, which never reaches a server. */
export const requestLinkFor = (token: string) => `/r${requestFragment}${token}`;

/**
 * Signing in leaves the page, so the link being viewed is remembered for the way back. It is the same bearer the visitor
 * already holds in the address bar, kept only in this tab's session storage. Two short-lived keys, both validated on
 * every read:
 *
 * - `requestReturnKey` is the intent of one sign-in attempt. It is written only when the visitor chooses a provider (never
 *   for a dialog that is cancelled), read once when that attempt returns, and cleared by every page load that is not
 *   that return. Thirty minutes is only a ceiling.
 * - `requestWelcomeKey` is a one-shot note from the account provider to the request page that the visitor just came back,
 *   so it can say so. It lives two minutes and is cleared as soon as the page has read it.
 *
 * Neither starts, submits or sends anything. Storage may be missing or may throw: every function degrades to "nothing was
 * remembered", and the visitor reopens the link.
 */
const returnTtlMs = 30 * 60 * 1000;
const welcomeTtlMs = 2 * 60 * 1000;

function put(
  storage: Pick<Storage, "setItem">,
  key: string,
  token: string,
  now: number,
) {
  if (!readRequestToken(requestFragment + token)) return false;
  try {
    storage.setItem(key, JSON.stringify({ token, at: now }));
    return true;
  } catch {
    return false;
  }
}
function get(
  storage: Pick<Storage, "getItem">,
  key: string,
  ttlMs: number,
  now: number,
): string | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    return typeof value.token === "string" &&
      typeof value.at === "number" &&
      now - value.at >= 0 &&
      now - value.at <= ttlMs &&
      readRequestToken(requestFragment + value.token)
      ? value.token
      : null;
  } catch {
    return null;
  }
}
/** True when the way back was remembered. */
export const rememberRequestReturn = (
  storage: Pick<Storage, "setItem">,
  token: string,
  now = Date.now(),
) => put(storage, requestReturnKey, token, now);
export const readRequestReturn = (
  storage: Pick<Storage, "getItem">,
  now = Date.now(),
) => get(storage, requestReturnKey, returnTtlMs, now);

export const rememberRequestWelcome = (
  storage: Pick<Storage, "setItem">,
  token: string,
  now = Date.now(),
) => put(storage, requestWelcomeKey, token, now);
export const readRequestWelcome = (
  storage: Pick<Storage, "getItem">,
  now = Date.now(),
) => get(storage, requestWelcomeKey, welcomeTtlMs, now);

/** Whether this tab can keep a marker at all, so the visitor can be told before leaving rather than after. */
export function canRemember(
  storage: Pick<Storage, "setItem" | "removeItem">,
): boolean {
  try {
    storage.setItem("edenforge-storage-probe", "1");
    storage.removeItem("edenforge-storage-probe");
    return true;
  } catch {
    return false;
  }
}
