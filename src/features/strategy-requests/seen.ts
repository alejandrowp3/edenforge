import { strategyCommandTime } from "./api.ts";

/**
 * When opening a proposal sends a `seen` marker, and under which identity.
 *
 * The marker names the revision that was actually presented, never a newer
 * one: the server refuses a revision the proposal has not reached and never
 * moves the watermark back, so the only things decided here are whether a
 * command is worth sending at all and whether a retry keeps its identity.
 *
 * - Only a read completed while this reader was open, in the recovery
 *   generation the entries belong to, counts (`fresh`): a cached row may
 *   describe a proposal that has since been withdrawn or changed.
 * - Hidden and blocked proposals are marked like any other when they are
 *   opened: the server's unread count includes them, so reading one is what
 *   clears it.
 * - One command per proposal revision: re-renders, remounts and background
 *   reads find the entry and send nothing.
 * - A marker whose outcome is unknown is retried under the same identity while
 *   its receipt would still replay it (24 hours, not the 168 of requester
 *   commands); after that a new identity is safe, since a watermark only moves
 *   forward and a second marker for the same revision changes nothing.
 * - A temporary refusal (quota, receipt capacity, an expired identity) defers
 *   the revision for a while instead of settling it: the next fresh read after
 *   that may try once more, but nothing retries on its own in a loop.
 */

/** `strategy_marker_command`: `deadline := command_time+interval '24 hours'` (migration 0015). */
export const markerWindowMs = 24 * 60 * 60 * 1000;
/** How long a temporary refusal holds an unmarked revision back. */
export const markerDeferMs = 5 * 60 * 1000;

export const markerReplayable = (commandId: string, now = Date.now()) =>
  strategyCommandTime(commandId) + markerWindowMs > now;

/** Refusals that say "not now" rather than "never". */
export const temporaryMarkerRefusals: ReadonlySet<string> = new Set([
  "quota-exceeded",
  "receipt-capacity",
  "command-expired",
]);

export type SeenTarget = {
  proposalId: string;
  revision: number;
  seenRevision: number;
  state: "active" | "withdrawn";
};

export type SeenEntry = {
  revision: number;
  commandId: string;
  /**
   * inflight: sent, no answer yet. done: confirmed, or refused for good.
   * retry: unknown outcome. deferred: refused for now, until `until`.
   */
  state: "inflight" | "done" | "retry" | "deferred";
  until?: number;
};

export type SeenDecision =
  | { send: false; reason: string }
  | { send: true; commandId: string; revision: number };

export function seenDecision(
  entry: SeenEntry | undefined,
  target: SeenTarget,
  fresh: boolean,
  newId: () => string,
  now = Date.now(),
): SeenDecision {
  if (!fresh) return { send: false, reason: "not-fresh" };
  if (target.state !== "active") return { send: false, reason: "withdrawn" };
  if (target.seenRevision >= target.revision)
    return { send: false, reason: "already-seen" };
  if (entry && entry.revision > target.revision)
    return { send: false, reason: "newer-sent" };
  const send = (commandId: string) =>
    ({ send: true, commandId, revision: target.revision }) as const;
  if (entry && entry.revision === target.revision) {
    if (entry.state === "inflight" || entry.state === "done")
      return { send: false, reason: "sent" };
    if (entry.state === "deferred" && (entry.until ?? 0) > now)
      return { send: false, reason: "deferred" };
    // Unknown outcome, or a deferral that has run out: the same identity while
    // the receipt window holds, a new one after it.
    if (markerReplayable(entry.commandId, now)) return send(entry.commandId);
  }
  return send(newId());
}

/** How one marker answer updates its entry. */
export function settleSeen(
  entry: SeenEntry,
  answer: { ok: true } | { ok: false; status?: number; code?: string },
  now = Date.now(),
): SeenEntry {
  if (answer.ok) return { ...entry, state: "done" };
  // No named answer: it may have committed, so the identity is kept.
  if (answer.status === undefined || answer.status >= 500)
    return { ...entry, state: "retry" };
  if (answer.code && temporaryMarkerRefusals.has(answer.code))
    return {
      ...entry,
      // An expired identity is never sent again.
      ...(answer.code === "command-expired" ? { commandId: "" } : {}),
      state: "deferred",
      until: now + markerDeferMs,
    };
  // proposal-unavailable, proposal-conflict, stale-generation, session
  // refusals: settled for this revision; the next fresh read decides again.
  return { ...entry, state: "done" };
}
