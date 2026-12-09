/**
 * The storage half of the sign-in return (public-return.ts), kept free of every dependency on purpose: it is imported by
 * `src/instrumentation-client.ts`, which must not load zod before it has decided how zod should behave on /r.
 */
export const requestReturnKey = "edenforge-request-return";
export const requestWelcomeKey = "edenforge-request-welcome";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const nothing: Store = {
  getItem: () => null,
  setItem: () => {
    throw new Error("session storage is unavailable");
  },
  removeItem: () => undefined,
};

/**
 * This tab's session storage, or a store that remembers nothing. Reading `window.sessionStorage` can itself throw
 * (blocked storage), so no caller touches it directly: a blocked tab loses the way back and nothing else.
 */
export function sessionStore(): Store {
  try {
    return window.sessionStorage;
  } catch {
    return nothing;
  }
}

export function dropKey(storage: Pick<Storage, "removeItem">, key: string) {
  try {
    storage.removeItem(key);
  } catch {
    /* Nothing to clear. */
  }
}
export const clearRequestReturn = (storage: Pick<Storage, "removeItem">) =>
  dropKey(storage, requestReturnKey);
export const clearRequestWelcome = (storage: Pick<Storage, "removeItem">) =>
  dropKey(storage, requestWelcomeKey);
