import { readShareToken, teamShareFragment } from "./api.ts";

/**
 * Sign-in leaves the page, so the link being copied is remembered for the way back. It is the same bearer
 * the visitor already holds in the address bar, kept only in this tab's session storage for a short time.
 * Nothing is copied by returning: the visitor chooses the destination again.
 */
export const copyReturnKey = "edenforge-team-copy-return";
const ttlMs = 30 * 60 * 1000;

export function rememberCopyReturn(
  storage: Pick<Storage, "setItem">,
  token: string,
  now = Date.now(),
) {
  try {
    storage.setItem(copyReturnKey, JSON.stringify({ token, at: now }));
  } catch {
    /* Without it, the visitor reopens the link after signing in. */
  }
}

export function readCopyReturn(
  storage: Pick<Storage, "getItem">,
  now = Date.now(),
): string | null {
  try {
    const raw = storage.getItem(copyReturnKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    return typeof value.token === "string" &&
      typeof value.at === "number" &&
      now - value.at >= 0 &&
      now - value.at <= ttlMs &&
      readShareToken(teamShareFragment + value.token)
      ? value.token
      : null;
  } catch {
    return null;
  }
}

export function clearCopyReturn(storage: Pick<Storage, "removeItem">) {
  try {
    storage.removeItem(copyReturnKey);
  } catch {
    /* Nothing to clear. */
  }
}

/**
 * Opens the exact team that was just copied, in the library it was copied to. Account-scoped, two minutes, and
 * consumed by the first Team Builder that applies it.
 */
export const openTeamKey = "edenforge-team-open";
const openTtlMs = 2 * 60 * 1000;
export type OpenTeam = { teamId: string; destination: "cloud" | "device" };
export function rememberOpenTeam(
  storage: Pick<Storage, "setItem">,
  account: string,
  open: OpenTeam,
  now = Date.now(),
) {
  try {
    storage.setItem(openTeamKey, JSON.stringify({ account, ...open, at: now }));
  } catch {
    /* Team Builder simply opens on its own selection. */
  }
}
export function readOpenTeam(
  storage: Pick<Storage, "getItem">,
  account: string,
  now = Date.now(),
): OpenTeam | null {
  try {
    const raw = storage.getItem(openTeamKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    return value.account === account &&
      typeof value.teamId === "string" &&
      (value.destination === "cloud" || value.destination === "device") &&
      typeof value.at === "number" &&
      now - value.at >= 0 &&
      now - value.at <= openTtlMs
      ? { teamId: value.teamId, destination: value.destination }
      : null;
  } catch {
    return null;
  }
}
export function clearOpenTeam(storage: Pick<Storage, "removeItem">) {
  try {
    storage.removeItem(openTeamKey);
  } catch {
    /* Nothing to clear. */
  }
}

/**
 * A Cloud copy that was sent but not confirmed. Kept in this tab so a reload can replay the SAME command
 * (never a new one) once the visitor asks. It holds no token: the link in the address bar supplies it, and a
 * fingerprint ties the record to that link. One record, bound to account, link and recovery generation, and it
 * never outlives the seven-day command window.
 */
export const heldCopyKey = "edenforge-team-copy-held";
export const heldCopyWindowMs = 7 * 24 * 60 * 60 * 1000;
const heldCopyLimit = 8;
export type StoredCopy = {
  account: string;
  fingerprint: string;
  generation: string;
  commandId: string;
};
type Stored = StoredCopy & { at: number };
function readAll(storage: Pick<Storage, "getItem">, now: number): Stored[] {
  try {
    const raw = storage.getItem(heldCopyKey);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (v): v is Stored =>
        !!v &&
        typeof v.account === "string" &&
        typeof v.fingerprint === "string" &&
        /^[a-f0-9]{64}$/.test(v.fingerprint) &&
        typeof v.generation === "string" &&
        typeof v.commandId === "string" &&
        typeof v.at === "number" &&
        now - v.at >= 0 &&
        now - v.at <= heldCopyWindowMs,
    );
  } catch {
    return [];
  }
}
function writeAll(
  storage: Pick<Storage, "setItem" | "removeItem">,
  list: Stored[],
) {
  try {
    if (list.length) storage.setItem(heldCopyKey, JSON.stringify(list));
    else storage.removeItem(heldCopyKey);
  } catch {
    /* Without it, a reload cannot recover the command and points to Cloud teams instead. */
  }
}
const same = (a: StoredCopy, b: Pick<StoredCopy, "account" | "fingerprint">) =>
  a.account === b.account && a.fingerprint === b.fingerprint;
export function rememberHeldCopy(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  value: StoredCopy,
  now = Date.now(),
) {
  const others = readAll(storage, now).filter((v) => !same(v, value));
  writeAll(storage, [...others, { ...value, at: now }].slice(-heldCopyLimit));
}
export function readHeldCopy(
  storage: Pick<Storage, "getItem">,
  key: Pick<StoredCopy, "account" | "fingerprint">,
  now = Date.now(),
): StoredCopy | null {
  const found = readAll(storage, now).find((v) => same(v, key));
  return found
    ? {
        account: found.account,
        fingerprint: found.fingerprint,
        generation: found.generation,
        commandId: found.commandId,
      }
    : null;
}
export function clearHeldCopy(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: Pick<StoredCopy, "account" | "fingerprint">,
  now = Date.now(),
) {
  writeAll(
    storage,
    readAll(storage, now).filter((v) => !same(v, key)),
  );
}
/** A one-way fingerprint of the link, so the stored record never contains the bearer token. */
export async function linkFingerprint(token: string) {
  const bytes = new TextEncoder().encode("edenforge-copy:" + token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
