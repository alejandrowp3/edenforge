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

/** Marks a freshly copied team to open when Team Builder next loads for the same destination. */
export const openTeamKey = "edenforge-team-open";
const openTtlMs = 2 * 60 * 1000;
export function rememberOpenTeam(
  storage: Pick<Storage, "setItem">,
  account: string,
  teamId: string,
  now = Date.now(),
) {
  try {
    storage.setItem(openTeamKey, JSON.stringify({ account, teamId, at: now }));
  } catch {
    /* Team Builder simply opens on its own selection. */
  }
}
export function readOpenTeam(
  storage: Pick<Storage, "getItem">,
  account: string,
  now = Date.now(),
): string | null {
  try {
    const raw = storage.getItem(openTeamKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    return value.account === account &&
      typeof value.teamId === "string" &&
      typeof value.at === "number" &&
      now - value.at >= 0 &&
      now - value.at <= openTtlMs
      ? value.teamId
      : null;
  } catch {
    return null;
  }
}
