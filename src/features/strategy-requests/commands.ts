import { z } from "zod";
import {
  strategyCommandTime,
  strategyCommandWindowMs,
  type previewResponseSchema,
  type strategyCommandSchema,
} from "./api.ts";
import type { requestMetadataSchema } from "./schema.ts";

type Reviewed = z.infer<typeof previewResponseSchema>;
type Operation = z.infer<typeof strategyCommandSchema>["operation"];
type Metadata = z.infer<typeof requestMetadataSchema>;

/**
 * Refusals that retire the review itself: the snapshot, the collection behind
 * it, the request's revision or the recovery generation moved underneath it.
 * The owner has to look at a new preview, so the same material is never resent.
 */
export const reviewAgainCodes = [
  "stale-review",
  "stale-source",
  "stale-generation",
  "snapshot-stale",
  "revision-conflict",
  "link-conflict",
] as const;
const reviewAgain: ReadonlySet<string> = new Set(reviewAgainCodes);

export type Outcome =
  /** The server answered. The identity is spent either way. */
  | { kind: "rejected"; code: string; review: boolean }
  /**
   * It may or may not have run. The identity is kept so a retry replays it.
   * `refused` names a transport refusal of this attempt (F44-1): it answers
   * this attempt only, never an earlier one under the same identity.
   */
  | { kind: "uncertain"; refused?: string };

/**
 * Only an answer from the server proves anything. A 5xx, a timeout and a
 * dropped connection all leave the outcome unknown, so the command is kept and
 * retried under its own identity rather than reissued as a new one.
 */
export function classifyOutcome(
  result: { status: number; code: string; transport?: boolean } | null,
  /** The identity was sent before without a known outcome. */
  replay = false,
): Outcome {
  if (!result) return { kind: "uncertain" };
  // An answer the API did not write (the edge firewall, a proxy, a timeout).
  // Only the known pre-service edge refusal answers a first attempt (F44-3):
  // anything else, and any refusal of a replay, leaves the outcome unknown.
  if (result.transport) {
    if (!replay && edgeRefusal(result))
      return { kind: "rejected", code: result.code, review: false };
    return replay
      ? { kind: "uncertain", refused: result.code }
      : { kind: "uncertain" };
  }
  if (result.status >= 500 && !reviewAgain.has(result.code))
    return { kind: "uncertain" };
  return {
    kind: "rejected",
    code: result.code,
    review: reviewAgain.has(result.code),
  };
}

/**
 * The code of a failed answer. An edge rate limit (Vercel firewall) answers 429
 * before the function runs, without the JSON body the API writes: that is the
 * transport refusal `rate-limited`, not an unexpected failure (P10-A F-P10A-2).
 */
export const failureCode = (error: string | undefined, status: number) =>
  error ?? (status === 429 ? "rate-limited" : "unexpected");

/**
 * A failed answer, decoded under the API's response contract: every refusal
 * the service writes is JSON with an `error` code. Anything else did not come
 * from the service (F44-1). Whether it settles anything is `edgeRefusal`'s
 * question, not this one's (F44-3).
 */
export function readCommandFailure(payload: unknown, status: number) {
  const error =
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    typeof (payload as { error: unknown }).error === "string"
      ? (payload as { error: string }).error
      : undefined;
  return { code: failureCode(error, status), transport: error === undefined };
}

/**
 * The one answer the service did not write that still settles a first attempt:
 * the edge rate limit, a 429 without the API's JSON body, which the firewall
 * sends before any function runs (F44-3). Every other body-less or malformed
 * answer — a 408, a proxy's page, a broken body — proves nothing about whether
 * the command ran. This is the documented firewall contract; it is simulated
 * in tests until the P10-B deployment rehearsal confirms the live response.
 */
export const edgeRefusal = (failure: { code: string; transport?: boolean }) =>
  failure.transport === true && failure.code === "rate-limited";

/** What to tell the owner of an identity still held after a refused retry. */
export const heldRefusalMessage = (code: string) =>
  code === "rate-limited"
    ? "Too many attempts. Your earlier attempt is still unconfirmed; try again in a minute."
    : "EdenForge couldn’t reach the server. Your earlier attempt is still unconfirmed; try again shortly.";

/** The moment `edenforge.strategy_request_command` stops accepting a retry. */
export const retryDeadline = (commandId: string) =>
  strategyCommandTime(commandId) + strategyCommandWindowMs;

/** A retry is only offered while the database would still replay it. */
export const canRetryCommand = (commandId: string, now = Date.now()) =>
  retryDeadline(commandId) > now;

/**
 * The confirmation of a reviewed create. Every authenticated field is copied
 * from the server's own preview — the disclosure it applied, the canonical
 * snapshot it signed, the expiry it derived and its MAC. Nothing is recomputed
 * here, so what the owner reviewed is exactly what is committed.
 */
export function createOperation(
  reviewed: Reviewed,
  input: { metadata: Metadata; linkNamespace: string },
): Extract<Operation, { kind: "create" }> {
  return {
    kind: "create",
    requestId: reviewed.requestId,
    metadata: input.metadata,
    disclosure: reviewed.disclosure,
    snapshot: reviewed.snapshot,
    expiresAt: reviewed.expiresAt,
    review: reviewed.review,
    linkNamespace: input.linkNamespace,
  };
}

/** The same rule for a refresh: the reviewed v+1 is what gets published. */
export function refreshOperation(
  reviewed: Reviewed,
  input: { expectedRevision: number; expectedSnapshotVersion: number },
): Extract<Operation, { kind: "refresh" }> {
  return {
    kind: "refresh",
    requestId: reviewed.requestId,
    expectedRevision: input.expectedRevision,
    expectedSnapshotVersion: input.expectedSnapshotVersion,
    disclosure: reviewed.disclosure,
    snapshot: reviewed.snapshot,
    expiresAt: reviewed.expiresAt,
    review: reviewed.review,
  };
}

/**
 * A stable rendering of a command payload: object keys are emitted in sorted
 * order at every depth, so two payloads built from the same input compare equal
 * whatever order the properties were written in.
 */
export function canonicalCommandInput(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map(canonicalCommandInput).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, held]) => held !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(
      ([key, held]) => `${JSON.stringify(key)}:${canonicalCommandInput(held)}`,
    )
    .join(",")}}`;
}

/**
 * Whether a resubmission is the *same* command rather than a new one. Only an
 * identical payload may travel under an identity the server has already seen:
 * anything the owner changed has to go out as a new command, so a replay can
 * never commit something other than what the first attempt carried.
 */
export const sameCommandInput = (a: unknown, b: unknown) =>
  canonicalCommandInput(a) === canonicalCommandInput(b);

/**
 * The end date a reopen would restore. P3 reopens a *closed* request only, and
 * refuses one whose stored end date has already passed unless the command
 * carries a new duration (`expiry-required`), so the owner is asked for one.
 */
export const reopenNeedsDuration = (expiresAt: string, now = Date.now()) =>
  Date.parse(expiresAt) <= now;

/**
 * P3 refuses an extension that does not move the end date forward
 * (`expiry-shortened`), so a duration landing on or before the current end date
 * is never offered.
 */
export const extendMovesForward = (
  days: number,
  expiresAt: string,
  now = Date.now(),
) => now + days * 86_400_000 > Date.parse(expiresAt);
