import { z } from "zod";
import { accountHeader } from "../collection/cloud-model.ts";
import type { TeamCommand } from "../team-builder/cloud-contract.ts";
import { newShareCommandId } from "./api.ts";
import {
  clearHeldCopy,
  linkFingerprint,
  readHeldCopy,
  rememberHeldCopy,
} from "./copy-return.ts";

export class CopyError extends Error {
  /** The server may have committed the copy even though no confirmation arrived. */
  readonly uncertain: boolean;
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number, uncertain = false) {
    super(copyErrorMessages[code] ?? copyErrorFallback);
    this.code = code;
    this.status = status;
    this.uncertain = uncertain;
  }
}

export const copyErrorMessages: Record<string, string> = {
  "team-capacity":
    "Cloud teams holds up to 50 teams. Delete a team before adding another.",
  "stale-generation":
    "Cloud teams were restored from a backup. Check your teams, then copy again if you still need it.",
  "session-expired": "Your session expired. Sign in again to continue.",
  "account-changed":
    "The signed-in account changed. Close this panel and try again.",
  "command-outside-window": "This attempt is too old to repeat. Start again.",
  "receipt-capacity":
    "Cloud teams reached its seven-day save limit. Try again after older saves expire.",
  "team-size": "This team is too large to copy.",
  "teams-unavailable":
    "Cloud teams isn't available right now. You can copy to this device instead.",
  "team-sharing-unavailable": "Copying isn't available right now.",
  forbidden: "This request was blocked. Reload the page and try again.",
};
export const copyErrorFallback =
  "Copying isn't available right now. Try again in a moment.";
export const uncertainMessage =
  "We couldn't confirm the copy. Try again: it can't create a second copy.";
export const restoredMessage =
  "An earlier attempt to copy this team wasn't confirmed. Try again to confirm it: it can't create a second copy.";
export const reconcileMessage =
  "We still can't tell whether the earlier copy was saved. Check Cloud teams before copying again, so you don't end up with two.";

const generationSchema = z.object({ generation: z.uuid() });
const acknowledgmentSchema = z.object({
  generation: z.uuid(),
  commandId: z.string(),
  teams: z
    .array(z.object({ teamId: z.uuid(), revision: z.literal(1) }))
    .length(1),
});

/** A reader of the recovery generation that every Cloud command binds to. */
export async function readCloudGeneration(
  account: string,
  signal?: AbortSignal,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch("/api/teams", {
      cache: "no-store",
      headers: { [accountHeader]: account },
      signal: AbortSignal.any([
        ...(signal ? [signal] : []),
        AbortSignal.timeout(20_000),
      ]),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new CopyError("network", 0);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new CopyError(errorCode(payload), response.status, false);
  const parsed = generationSchema.safeParse(payload);
  if (!parsed.success) throw new CopyError("unavailable", 502);
  return parsed.data.generation;
}

function errorCode(payload: unknown) {
  return payload && typeof payload === "object" && "error" in payload
    ? String((payload as { error: unknown }).error)
    : "unavailable";
}

export type HeldCopy = {
  account: string;
  command: TeamCommand;
  /** An earlier attempt of this command ended with an unknown outcome. */
  unresolved: boolean;
};

export function newCopyCommand(
  account: string,
  generation: string,
  token: string,
): HeldCopy {
  return {
    account,
    unresolved: false,
    command: {
      generation,
      commandId: newShareCommandId(),
      operation: { kind: "import-share", token },
    },
  };
}

/** Sends the held command. The same command and ID are replayed until its outcome is known. */
export async function sendCloudCopy(
  held: HeldCopy,
): Promise<{ teamId: string }> {
  let response: Response;
  try {
    response = await fetch("/api/teams", {
      method: "POST",
      cache: "no-store",
      headers: {
        [accountHeader]: held.account,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(held.command),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CopyError("network", 0, true);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new CopyError(
      errorCode(payload),
      response.status,
      response.status >= 500,
    );
  const parsed = acknowledgmentSchema.safeParse(payload);
  if (
    !parsed.success ||
    parsed.data.commandId !== held.command.commandId ||
    parsed.data.generation !== held.command.generation
  )
    throw new CopyError("unavailable", 502, true);
  return { teamId: parsed.data.teams[0].teamId };
}

type Slot = { current: HeldCopy | null };
type Storage3 = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type CopyContext = {
  account: string;
  token: string;
  storage: Storage3;
  held: Slot;
  readGeneration?: typeof readCloudGeneration;
  send?: typeof sendCloudCopy;
};
export type CopyAttempt =
  | { kind: "copied"; teamId: string }
  /** The outcome is unknown. The same command stays held and may be replayed. */
  | { kind: "uncertain" }
  /** A refusal that cannot show an earlier unknown attempt did not commit: check Cloud teams first. */
  | { kind: "reconcile"; error: CopyError }
  /** A first attempt was refused outright, so nothing was stored. */
  | { kind: "refused"; error: CopyError };

/**
 * Brings back, after a reload, the command an earlier attempt left unconfirmed. It restores the command only; it
 * never sends it. A record for another account, another link or an expired window is ignored.
 */
/** A command held in memory counts only for the same account and the same link. */
function holds(ctx: CopyContext, held: HeldCopy | null): held is HeldCopy {
  const operation = held?.command.operation;
  return (
    !!held &&
    held.account === ctx.account &&
    operation?.kind === "import-share" &&
    operation.token === ctx.token
  );
}

export async function restoreHeldCopy(ctx: CopyContext): Promise<boolean> {
  if (holds(ctx, ctx.held.current)) return true;
  const fingerprint = await linkFingerprint(ctx.token);
  const stored = readHeldCopy(ctx.storage, {
    account: ctx.account,
    fingerprint,
  });
  if (!stored) return false;
  // Another path may have filled the slot while storage was being read; an existing command is never replaced.
  if (holds(ctx, ctx.held.current)) return true;
  ctx.held.current = {
    account: ctx.account,
    unresolved: true,
    command: {
      generation: stored.generation,
      commandId: stored.commandId,
      operation: { kind: "import-share", token: ctx.token },
    },
  };
  return true;
}

/** Sends the held command, or builds one first. Exactly one command identity exists per account and link. */
export async function runCloudCopy(ctx: CopyContext): Promise<CopyAttempt> {
  const send = ctx.send ?? sendCloudCopy;
  const key = {
    account: ctx.account,
    fingerprint: await linkFingerprint(ctx.token),
  };
  if (ctx.held.current && !holds(ctx, ctx.held.current))
    ctx.held.current = null;
  let held: HeldCopy | null = null;
  try {
    // A retained command for this account and link is looked up first, so submitting before the dialog's own
    // restoration has finished still replays it instead of creating a second identity.
    await restoreHeldCopy(ctx);
    held = ctx.held.current;
    if (!held) {
      const generation = await (ctx.readGeneration ?? readCloudGeneration)(
        ctx.account,
      );
      // Re-checked after the wait: a concurrent restore or submit may have set the command meanwhile.
      held = ctx.held.current ??= newCopyCommand(
        ctx.account,
        generation,
        ctx.token,
      );
    }
    // Recorded before sending: a reload mid-request must still find the command that may have committed.
    rememberHeldCopy(ctx.storage, {
      ...key,
      generation: held.command.generation,
      commandId: held.command.commandId,
    });
    const { teamId } = await send(held);
    ctx.held.current = null;
    clearHeldCopy(ctx.storage, key);
    return { kind: "copied", teamId };
  } catch (error) {
    if (!(error instanceof CopyError)) throw error;
    if (error.uncertain) {
      if (held) ctx.held.current = { ...held, unresolved: true };
      return { kind: "uncertain" };
    }
    if (held?.unresolved) return { kind: "reconcile", error };
    ctx.held.current = null;
    clearHeldCopy(ctx.storage, key);
    return { kind: "refused", error };
  }
}

/** The visitor chose to check Cloud teams: the unconfirmed command is dropped so a later copy starts fresh. */
export async function acknowledgeReconcile(ctx: CopyContext) {
  ctx.held.current = null;
  clearHeldCopy(ctx.storage, {
    account: ctx.account,
    fingerprint: await linkFingerprint(ctx.token),
  });
}
