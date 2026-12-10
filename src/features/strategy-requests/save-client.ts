import { z } from "zod";
import { accountHeader } from "../collection/cloud-model.ts";
import type { TeamCommand } from "../team-builder/cloud-contract.ts";
import { newStrategyCommandId } from "./api.ts";

/**
 * Save to my teams (P9b), the client side. Two separate commands, in order:
 *
 * 1. The copy (`import-proposal` on `/api/teams`). The server decides it from
 *    the proposal as committed, never from what this client read, and files it
 *    under the proposal revision's own origin. A second save of the same
 *    revision, by retry, by a fresh command after a reload, or from another
 *    tab, returns the copy that already exists. So an unknown outcome is always
 *    safe to repeat, and nothing here has to be persisted across a reload.
 * 2. The saved marker (`save` on the P9a moderation endpoint), sent only after
 *    a confirmed copy and only for the revision that was copied. It has its own
 *    24-hour receipts and daily budget. A marker that fails never undoes or
 *    repeats a copy; it is reported as a partial outcome and can be sent again.
 *
 * Both commands are held until their outcome is known, so a retry repeats the
 * same command identity exactly, as every P9a command does.
 */

export type SaveTarget = {
  account: string;
  /** The recovery generation the reader's coherent read was taken at. */
  generation: string;
  requestId: string;
  proposalId: string;
  revision: number;
};

export type HeldSave = {
  target: SaveTarget;
  copy: TeamCommand;
  /** Set once the copy is confirmed: the team it produced. */
  saved?: { teamId: string; copy: "created" | "existing" };
  /** The marker command, once one was sent; kept until it is confirmed. */
  marker?: { commandId: string };
};

/** Every held save of one account, by proposal revision. Lives in the account's query cache. */
export type SaveWork = { saves: Map<string, HeldSave> };

export const saveSlot = (target: SaveTarget) =>
  `${target.requestId}|${target.proposalId}|${target.revision}`;

export type CopyOutcome =
  | { kind: "saved"; teamId: string; copy: "created" | "existing" }
  /** The copy was made before and deleted: a new one needs the requester's confirmation. */
  | { kind: "deleted-before"; confirmation: string }
  | { kind: "library-full" }
  /** The proposal changed since it was read: read it again before deciding. */
  | { kind: "stale-revision" }
  /** Withdrawn, hidden, blocked or no longer this account's to read. */
  | { kind: "unavailable" }
  /** Cloud teams were restored, or the account's generation moved: read again. */
  | { kind: "generation-changed" }
  /** The server may have made the copy. Repeating is safe: it cannot make a second one. */
  | { kind: "uncertain" }
  | { kind: "session"; status: number }
  | { kind: "refused"; code: string };

export type MarkerOutcome =
  | { kind: "marked" }
  | { kind: "uncertain" }
  | { kind: "session"; status: number }
  | { kind: "refused"; code: string };

const ackSchema = z.object({
  generation: z.uuid(),
  commandId: z.string(),
  copy: z.enum(["created", "existing"]),
  teams: z
    .array(z.object({ teamId: z.uuid(), revision: z.number().int().min(1) }))
    .length(1),
});
const confirmationSchema = z.object({
  error: z.literal("copy-confirmation"),
  confirmation: z.string().regex(/^[a-f0-9]{64}$/),
});
const markerAckSchema = z.object({
  kind: z.literal("save"),
  commandId: z.string(),
  proposalId: z.uuid(),
  savedRevision: z.number().int().nullable(),
});

const errorOf = (payload: unknown) =>
  payload && typeof payload === "object" && "error" in payload
    ? String((payload as { error: unknown }).error)
    : "unavailable";

type Fetch = typeof fetch;

/** The held save for this revision, or a new one bound to the reader's generation. */
export function holdSave(
  work: SaveWork,
  target: SaveTarget,
  confirmation?: string,
): HeldSave {
  const slot = saveSlot(target);
  const found = work.saves.get(slot);
  // A held command counts only for the same account and generation; a
  // confirmation is a new decision, so it is a new command.
  if (
    found &&
    found.target.account === target.account &&
    found.target.generation === target.generation &&
    (confirmation === undefined ||
      (found.copy.operation.kind === "import-proposal" &&
        found.copy.operation.confirmation === confirmation))
  )
    return found;
  const held: HeldSave = {
    target,
    copy: {
      generation: target.generation,
      commandId: newStrategyCommandId(),
      operation: {
        kind: "import-proposal",
        requestId: target.requestId,
        proposalId: target.proposalId,
        revision: target.revision,
        ...(confirmation ? { confirmation } : {}),
      },
    },
  };
  work.saves.set(slot, held);
  return held;
}

/** Sends the held copy command. A known refusal drops it; an unknown outcome keeps it for an exact retry. */
export async function sendCopy(
  work: SaveWork,
  held: HeldSave,
  fetcher: Fetch = fetch,
): Promise<CopyOutcome> {
  if (held.saved) return { kind: "saved", ...held.saved };
  const drop = () => {
    if (work.saves.get(saveSlot(held.target)) === held)
      work.saves.delete(saveSlot(held.target));
  };
  let response: Response;
  try {
    response = await fetcher("/api/teams", {
      method: "POST",
      cache: "no-store",
      headers: {
        [accountHeader]: held.target.account,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(held.copy),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { kind: "uncertain" };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const ack = ackSchema.safeParse(payload);
    if (
      !ack.success ||
      ack.data.commandId !== held.copy.commandId ||
      ack.data.generation !== held.copy.generation
    )
      return { kind: "uncertain" };
    held.saved = { teamId: ack.data.teams[0].teamId, copy: ack.data.copy };
    return { kind: "saved", ...held.saved };
  }
  if (response.status >= 500) return { kind: "uncertain" };
  // From here on the server answered for this exact command: a refusal is
  // definitive (a committed copy would have been replayed from its receipt).
  drop();
  const code = errorOf(payload);
  if (response.status === 401 || response.status === 403)
    return { kind: "session", status: response.status };
  if (code === "copy-confirmation") {
    const parsed = confirmationSchema.safeParse(payload);
    return parsed.success
      ? { kind: "deleted-before", confirmation: parsed.data.confirmation }
      : { kind: "refused", code };
  }
  if (code === "team-capacity") return { kind: "library-full" };
  if (code === "proposal-conflict") return { kind: "stale-revision" };
  if (code === "proposal-unavailable") return { kind: "unavailable" };
  if (code === "stale-generation") return { kind: "generation-changed" };
  return { kind: "refused", code };
}

/**
 * Sends the saved marker for the revision that was copied, after the copy is
 * confirmed. It never runs before, so the marker can never name a revision that
 * was not copied, and a marker that fails leaves the copy as it is.
 */
export async function sendMarker(
  work: SaveWork,
  held: HeldSave,
  fetcher: Fetch = fetch,
): Promise<MarkerOutcome> {
  if (!held.saved) throw new Error("A saved marker follows a confirmed copy.");
  held.marker ??= { commandId: newStrategyCommandId() };
  const { target } = held;
  let response: Response;
  try {
    response = await fetcher(
      `/api/strategy-requests/${encodeURIComponent(target.requestId)}/moderation`,
      {
        method: "POST",
        cache: "no-store",
        headers: {
          [accountHeader]: target.account,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "command",
          command: {
            generation: target.generation,
            commandId: held.marker.commandId,
            operation: {
              kind: "save",
              requestId: target.requestId,
              proposalId: target.proposalId,
              revision: target.revision,
            },
          },
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
  } catch {
    return { kind: "uncertain" };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const ack = markerAckSchema.safeParse(payload);
    if (!ack.success || ack.data.commandId !== held.marker.commandId)
      return { kind: "uncertain" };
    if (work.saves.get(saveSlot(target)) === held)
      work.saves.delete(saveSlot(target));
    return { kind: "marked" };
  }
  if (response.status >= 500) return { kind: "uncertain" };
  const code = errorOf(payload);
  // A refused marker is final for this identity; a later repair is a new one.
  held.marker = undefined;
  if (response.status === 401 || response.status === 403)
    return { kind: "session", status: response.status };
  return { kind: "refused", code };
}
