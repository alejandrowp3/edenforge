import {
  decodeGuestTeamLibrary,
  guestTeamStorageKey,
  type GuestTeamEntry,
} from "../team-builder/library.ts";
import { projectPublicTeam, type PublicTeam } from "./projection.ts";

/** What the player reviewed: the exact local team bytes and the public projection derived from them. */
export type DeviceCapture = {
  libraryId: string;
  teamId: string;
  revision: number;
  raw: string;
  projection: PublicTeam;
};

export function captureDeviceTeam(
  libraryId: string,
  entry: GuestTeamEntry,
): DeviceCapture {
  return {
    libraryId,
    teamId: entry.team.id,
    revision: entry.revision,
    raw: JSON.stringify(entry.team),
    projection: projectPublicTeam(entry.team),
  };
}

export type CaptureCheck = "same" | "changed" | "unverifiable";

/**
 * Re-reads the stored library under the same Web Lock the Guest store writes with and compares the reviewed bytes.
 * The lock is released before this returns, so no lock is held across network I/O. Without Web Locks the
 * snapshot cannot be verified and must not be published.
 */
export async function verifyDeviceCapture(
  capture: DeviceCapture,
  env: {
    locks?: Pick<LockManager, "request">;
    storage: Pick<Storage, "getItem">;
  },
): Promise<CaptureCheck> {
  if (!env.locks) return "unverifiable";
  return env.locks.request(
    guestTeamStorageKey,
    { mode: "shared" },
    async (): Promise<CaptureCheck> => {
      try {
        const raw = env.storage.getItem(guestTeamStorageKey);
        if (raw === null) return "changed";
        const library = decodeGuestTeamLibrary(raw);
        const entry = library.teams.find(
          ({ team }) => team.id === capture.teamId,
        );
        return library.id === capture.libraryId &&
          entry?.revision === capture.revision &&
          JSON.stringify(entry.team) === capture.raw
          ? "same"
          : "changed";
      } catch {
        return "unverifiable";
      }
    },
  );
}

export const shareReturnKey = "edenforge-team-share-return";
const returnKey = shareReturnKey;
const returnTtlMs = 30 * 60 * 1000;
export type ShareReturn = {
  libraryId: string;
  teamId: string;
  revision: number;
};

/** Remembers which team was being shared across the sign-in redirect. It holds no team content. */
export function rememberShareReturn(
  storage: Pick<Storage, "setItem">,
  value: ShareReturn,
  now = Date.now(),
) {
  try {
    storage.setItem(returnKey, JSON.stringify({ ...value, at: now }));
  } catch {
    /* Without it, the player simply reopens Share team after signing in. */
  }
}

export function readShareReturn(
  storage: Pick<Storage, "getItem">,
  now = Date.now(),
): ShareReturn | null {
  try {
    const raw = storage.getItem(returnKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    return typeof value.libraryId === "string" &&
      typeof value.teamId === "string" &&
      typeof value.revision === "number" &&
      typeof value.at === "number" &&
      now - value.at >= 0 &&
      now - value.at <= returnTtlMs
      ? {
          libraryId: value.libraryId,
          teamId: value.teamId,
          revision: value.revision,
        }
      : null;
  } catch {
    return null;
  }
}

export function clearShareReturn(storage: Pick<Storage, "removeItem">) {
  try {
    storage.removeItem(returnKey);
  } catch {
    /* Nothing to clear. */
  }
}
