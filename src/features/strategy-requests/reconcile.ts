/**
 * What reading the server established about one requester command whose
 * outcome the browser does not know.
 *
 * - `committed`: this very command's change is on the server.
 * - `absent`: this command did not commit and can no longer commit.
 * - `unattributed`: the request moved, or the service was restored, but
 *   nothing ties that to this command, and the identity can no longer settle
 *   it either way.
 * - `unconfirmed`: nothing settles it yet. The original attempt may still
 *   arrive, or it may have been a successful no-op (close, reopen, hide,
 *   restore, block and unblock write a receipt without moving the revision
 *   when the target state already holds). The identity stays held, so an
 *   explicit retry sends it again unchanged.
 *
 * A request revision that moved past the one a command expected says only that
 * *some* change landed: moderation moves the same revision, so it is never
 * taken as proof (P9a, F41-1). Where the receipt contract can answer, the held
 * command is replayed under its own identity with its exact bytes:
 * `strategy_request_command` returns a live receipt before it checks the
 * expected revision, so a command that committed replays its original result,
 * while one that did not is refused with `revision-conflict` because its
 * expected revision is behind — and, being behind, it can never commit later
 * either. A replay is never sent while the expected revision still matches:
 * there it could perform the change for the first time, which only an explicit
 * retry may do.
 */
export type Verdict = "committed" | "absent" | "unattributed" | "unconfirmed";

export type HeldCommand = {
  generation: string;
  commandId: string;
  operation: {
    kind: string;
    requestId: string;
    expectedRevision?: number;
  };
};

export type ReconcileIO = {
  /** The request's current revision, read from the server. */
  readRevision(requestId: string): Promise<number>;
  /**
   * Sends the held command again, unchanged. Resolves with `ok` for a receipt
   * of this identity, or with the refusal code the server named. A transport
   * failure rejects, which leaves the command held.
   */
  replay(): Promise<{ ok: true } | { ok: false; code: string }>;
  /**
   * Whether the database would still accept this identity: before its 168-hour
   * deadline nothing proves the original attempt cannot still commit.
   */
  replayable: boolean;
};

export async function reconcileVerdict(
  held: HeldCommand,
  overview: { generation: string; requests: readonly { id: string }[] },
  io: ReconcileIO,
): Promise<Verdict> {
  const { operation } = held;
  // Receipts and revisions belong to a recovery generation. After a restore
  // the server refuses this identity (`stale-generation`), so it can neither
  // commit later nor be replayed, and nothing read now speaks for it.
  if (overview.generation !== held.generation) return "unattributed";
  const listed = overview.requests.some((r) => r.id === operation.requestId);
  // Only this owner creates or deletes this request, under this identity: its
  // existence settles a create and its absence a delete. The opposite reading
  // may be an attempt still on its way, unless the identity has expired.
  if (operation.kind === "create")
    return listed ? "committed" : io.replayable ? "unconfirmed" : "absent";
  if (operation.kind === "delete")
    return listed ? (io.replayable ? "unconfirmed" : "absent") : "committed";
  // Gone for another reason: nothing here can say what this command did.
  if (!listed || operation.expectedRevision === undefined)
    return "unattributed";
  const revision = await io.readRevision(operation.requestId);
  if (revision <= operation.expectedRevision)
    // Unmoved: still pending, or a no-op whose receipt was lost. Past its
    // deadline the server refuses the identity, so it can no longer commit —
    // but an expired no-op may have succeeded, and nothing can show it now.
    return io.replayable ? "unconfirmed" : "unattributed";
  // Moved, by this command or another: only its own receipt can tell.
  if (!io.replayable) return "unattributed";
  const replayed = await io.replay();
  if (replayed.ok) return "committed";
  return replayed.code === "revision-conflict" ? "absent" : "unattributed";
}

/** How a reconciliation is reported to the owner: never as a success it did not prove. */
export const verdictNotice: Record<
  Verdict,
  { tone: "success" | "info" | "warning"; message: string }
> = {
  committed: { tone: "success", message: "Your last change was saved." },
  absent: {
    tone: "info",
    message:
      "Your last change isn’t on the server, and that attempt can no longer apply. What you see is the current state; make the change again if you still want it.",
  },
  unconfirmed: {
    tone: "warning",
    message:
      "EdenForge can’t confirm your last change yet. It may still be on its way, or it may have changed nothing because the request was already that way. Retry the same attempt — it can’t apply twice — or check again shortly.",
  },
  unattributed: {
    tone: "warning",
    message:
      "EdenForge can’t confirm whether your last change was applied. Check the current state before making it again.",
  },
};
