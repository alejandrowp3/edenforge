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
  /** It may or may not have run. The identity is kept so a retry replays it. */
  | { kind: "uncertain" };

/**
 * Only an answer from the server proves anything. A 5xx, a timeout and a
 * dropped connection all leave the outcome unknown, so the command is kept and
 * retried under its own identity rather than reissued as a new one.
 */
export function classifyOutcome(
  result: { status: number; code: string } | null,
): Outcome {
  if (!result) return { kind: "uncertain" };
  if (result.status >= 500 && !reviewAgain.has(result.code))
    return { kind: "uncertain" };
  return {
    kind: "rejected",
    code: result.code,
    review: reviewAgain.has(result.code),
  };
}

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
