/**
 * When opening a proposal sends a `seen` marker, and under which identity.
 *
 * The marker names the revision that was actually presented, never a newer
 * one: the server refuses a revision the proposal has not reached and never
 * moves the watermark back, so the only things decided here are whether a
 * command is worth sending at all and whether a retry keeps its identity.
 *
 * - Only a read completed while this reader was open counts (`fresh`): a cached
 *   row may describe a proposal that has since been withdrawn or changed.
 * - Hidden and blocked proposals are marked like any other when they are
 *   opened: the server's unread count includes them, so reading one is what
 *   clears it.
 * - One command per proposal revision: re-renders, remounts and background
 *   reads find the entry and send nothing.
 * - A marker whose outcome is unknown is retried under the same identity while
 *   the receipt would still replay it; otherwise a new identity is safe, since
 *   a watermark only moves forward.
 */
export type SeenTarget = {
  proposalId: string;
  revision: number;
  seenRevision: number;
  state: "active" | "withdrawn";
};

export type SeenEntry = {
  revision: number;
  commandId: string;
  /** inflight: sent, no answer yet. done: settled either way. retry: unknown outcome. */
  state: "inflight" | "done" | "retry";
};

export type SeenDecision =
  | { send: false; reason: string }
  | { send: true; commandId: string; revision: number };

export function seenDecision(
  entry: SeenEntry | undefined,
  target: SeenTarget,
  fresh: boolean,
  newId: () => string,
  replayable: (commandId: string) => boolean,
): SeenDecision {
  if (!fresh) return { send: false, reason: "not-fresh" };
  if (target.state !== "active") return { send: false, reason: "withdrawn" };
  if (target.seenRevision >= target.revision)
    return { send: false, reason: "already-seen" };
  if (entry && entry.revision > target.revision)
    return { send: false, reason: "newer-sent" };
  if (entry && entry.revision === target.revision) {
    if (entry.state !== "retry") return { send: false, reason: "sent" };
    if (replayable(entry.commandId))
      return {
        send: true,
        commandId: entry.commandId,
        revision: target.revision,
      };
  }
  return { send: true, commandId: newId(), revision: target.revision };
}
