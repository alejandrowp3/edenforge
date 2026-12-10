/**
 * What reading the server established about one requester command whose
 * outcome the browser does not know.
 *
 * - `committed`: this very command's change is on the server.
 * - `absent`: this command did not commit and, against the state now read, can
 *   no longer commit.
 * - `unattributed`: the request moved, but nothing proves it was this command.
 *
 * A request revision that moved past the one a command expected says only that
 * *some* change landed. Moderation (hide, restore, block, unblock) moves the
 * same revision, so it is never taken as proof on its own (P9a). Where the
 * receipt contract can answer, the held command is replayed under its own
 * identity with its exact bytes: `strategy_request_command` checks the receipt
 * before the expected revision, so a command that committed replays its
 * original result, while one that did not is refused with `revision-conflict`
 * because its expected revision is already behind. A replay in that state can
 * therefore never commit anything new.
 */
export type Verdict = "committed" | "absent" | "unattributed";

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
  /** Whether the database would still replay this identity. */
  replayable: boolean;
};

export async function reconcileVerdict(
  held: HeldCommand,
  overview: { generation: string; requests: readonly { id: string }[] },
  io: ReconcileIO,
): Promise<Verdict> {
  const { operation } = held;
  const listed = overview.requests.some((r) => r.id === operation.requestId);
  // A create is accounted for by its request existing, a delete by it being
  // gone: only this owner can create or delete it, under these identities.
  if (operation.kind === "create") return listed ? "committed" : "absent";
  if (operation.kind === "delete") return listed ? "absent" : "committed";
  // Gone for another reason: nothing here can say what this command did.
  if (!listed || operation.expectedRevision === undefined)
    return "unattributed";
  const revision = await io.readRevision(operation.requestId);
  // Every command of this kind moves the revision when it commits.
  if (revision <= operation.expectedRevision) return "absent";
  // Receipts belong to a recovery generation; a restored service has none of
  // this one's, so a replay could prove nothing.
  if (overview.generation !== held.generation || !io.replayable)
    return "unattributed";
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
      "Your last change isn’t on the server. What you see is the current state. If that attempt is still being processed it may still arrive; making the change again can’t apply it twice.",
  },
  unattributed: {
    tone: "warning",
    message:
      "The request changed, but EdenForge can’t confirm that your last change was part of it. Check the current state before making it again.",
  },
};
