import { z } from "zod";
import { publicTeamSchema } from "../team-sharing/projection.ts";
import {
  charactersSchema,
  disclosureSchema,
  snapshotSchema,
  strategyErrorCodes,
  requestMetadataSchema,
} from "./schema.ts";
import { limits, requestDurationDays } from "./limits.ts";

// Wire contract between the requester UI and /api/strategy-requests. Both sides
// parse with these schemas, as Team Sharing does for /api/team-shares.

/** The token travels in the fragment, never in a path, query string or log. */
export const requestTokenPattern = /^[A-Za-z0-9_-]{32}$/;
export const requestFragment = "#r=";
export const requestReviewPattern = /^[1-9][0-9]{0,4}\.[a-f0-9]{64}$/;

/**
 * Largest accepted body: a snapshot at its ceiling (a confirmation echoes the
 * reviewed snapshot) plus the command envelope. A guest preview carries a raw
 * collection instead, which is bounded by the same ceiling.
 */
export const maxStrategyRequestBytes = limits.snapshotBytes + 64 * 1024;
/** A resolve body is a token and nothing else. */
export const maxResolveRequestBytes = 1024;

const requestId = z.uuidv7().transform((value) => value.toLowerCase());
const commandId = requestId;
const revision = z.number().int().min(1).max(2_147_483_647);
const snapshotVersion = revision;
const review = z.string().regex(requestReviewPattern);
const expiresAt = z.iso.datetime();
/**
 * An instant exactly as `edenforge.resolve_strategy_request` returns it. The function builds jsonb from a timestamptz,
 * and PostgreSQL writes that with a numeric offset and as many fractional digits as the value has
 * ("2027-01-08T12:34:56.789012+00:00", "…56.78+00:00", "…56+00:00"), never a bare "Z". Commands keep the stricter
 * `expiresAt` above: a client sends an instant, it does not receive one in this form.
 */
const resolvedInstant = z.iso.datetime({ offset: true });
const expiresInDays = z.union([
  z.literal(requestDurationDays[0]),
  z.literal(requestDurationDays[1]),
  z.literal(requestDurationDays[2]),
]);

/** On a refresh, a field left out keeps what is published and a null team removes it. */
const asked = {
  team: publicTeamSchema.nullable().optional(),
  characters: charactersSchema.optional(),
};
const createPreview = z.strictObject({
  kind: z.literal("create"),
  ...asked,
  requestId,
  source: z.enum(["cloud", "guest-published"]),
  disclosure: disclosureSchema,
  expiresInDays,
  /** Required for a guest-published source: the collection the owner publishes. */
  collection: z.unknown().optional(),
});
const refreshPreview = z.strictObject({
  kind: z.literal("refresh"),
  ...asked,
  requestId,
  source: z.enum(["cloud", "guest-published"]),
  disclosure: disclosureSchema,
  expectedSnapshotVersion: snapshotVersion,
  collection: z.unknown().optional(),
});
export const previewSchema = z.discriminatedUnion("kind", [
  createPreview,
  refreshPreview,
]);

const create = z.strictObject({
  kind: z.literal("create"),
  requestId,
  metadata: requestMetadataSchema,
  disclosure: disclosureSchema,
  snapshot: z.unknown(),
  expiresAt,
  review,
  linkNamespace: z.uuid(),
});
const refresh = z.strictObject({
  kind: z.literal("refresh"),
  requestId,
  expectedRevision: revision,
  expectedSnapshotVersion: snapshotVersion,
  disclosure: disclosureSchema,
  snapshot: z.unknown(),
  expiresAt,
  review,
});
const edit = z.strictObject({
  kind: z.literal("edit"),
  requestId,
  expectedRevision: revision,
  metadata: requestMetadataSchema,
});
const close = z.strictObject({
  kind: z.literal("close"),
  requestId,
  expectedRevision: revision,
});
const reopen = z.strictObject({
  kind: z.literal("reopen"),
  requestId,
  expectedRevision: revision,
  expiresInDays: expiresInDays.optional(),
});
const extend = z.strictObject({
  kind: z.literal("extend"),
  requestId,
  expectedRevision: revision,
  expiresInDays,
});
const replace = z.strictObject({
  kind: z.literal("replace"),
  requestId,
  expectedRevision: revision,
  expectedLinkGeneration: revision,
});
const remove = z.strictObject({
  kind: z.literal("delete"),
  requestId,
  expectedRevision: revision,
});
export const strategyCommandSchema = z.strictObject({
  generation: z.uuid(),
  commandId,
  operation: z.discriminatedUnion("kind", [
    create,
    refresh,
    edit,
    close,
    reopen,
    extend,
    replace,
    remove,
  ]),
});
export type StrategyCommand = z.infer<typeof strategyCommandSchema>;

export const strategyRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("preview"), preview: previewSchema }),
  z.strictObject({
    action: z.literal("command"),
    command: strategyCommandSchema,
  }),
  /** The owner's own copy of the current link; it is never part of a read model. */
  z.strictObject({ action: z.literal("link"), requestId }),
]);
export type StrategyRequestBody = z.input<typeof strategyRequestSchema>;

export const previewResponseSchema = z.strictObject({
  generation: z.uuid(),
  requestId: z.uuid(),
  snapshot: snapshotSchema,
  snapshotVersion,
  disclosure: disclosureSchema,
  expiresAt,
  review,
  /** The Cloud revision the snapshot was taken from; null for a guest source. */
  sourceRevision: z.number().int().nonnegative().nullable(),
});

export const requestSummarySchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  status: z.enum(["open", "closed", "expired"]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  expiresAt,
  revision,
  snapshotVersion,
  linkGeneration: revision,
  unread: z.number().int().nonnegative(),
  proposals: z.number().int().nonnegative(),
});
export const snapshotHistorySchema = z.array(
  z.strictObject({
    version: snapshotVersion,
    at: z.iso.datetime(),
    forms: z.number().int().nonnegative(),
    disclosure: disclosureSchema,
  }),
);
export const requestDetailSchema = requestSummarySchema.extend({
  description: z.string(),
  constraints: z.array(z.string()),
  videos: z.array(z.unknown()),
  acceptGuests: z.boolean(),
  snapshot: snapshotSchema,
  snapshotRefreshedAt: z.iso.datetime(),
  snapshotHistory: snapshotHistorySchema,
  /** Present only when the owner asked for it through the `link` action. */
  keyVersionAvailable: z.boolean(),
});
export const overviewSchema = z.strictObject({
  generation: z.uuid(),
  openLimit: z.number().int().positive(),
  retainedLimit: z.number().int().positive(),
  unread: z.number().int().nonnegative(),
  requests: z.array(requestSummarySchema),
});
export type StrategyOverview = z.infer<typeof overviewSchema>;
export const linkResponseSchema = z.strictObject({
  requestId: z.uuid(),
  linkGeneration: revision,
  url: z.string(),
});
export const commandResponseSchema = z.strictObject({
  generation: z.uuid(),
  commandId: z.uuid(),
  requestId: z.uuid(),
  revision,
  snapshotVersion,
  linkGeneration: revision,
  deleted: z.boolean(),
});

export const publicRequestSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("open"),
    id: z.uuid(),
    title: z.string(),
    description: z.string(),
    constraints: z.array(z.unknown()),
    videos: z.array(z.unknown()),
    snapshot: snapshotSchema,
    snapshotVersion,
    expiresAt: resolvedInstant,
    /** Only in the answer to a page that asked: it may offer to send a team without an account. */
    acceptsGuests: z.boolean().optional(),
  }),
  z.strictObject({ status: z.literal("closed"), title: z.string() }),
  z.strictObject({ status: z.literal("expired"), title: z.string() }),
]);
export type PublicRequest = z.infer<typeof publicRequestSchema>;

/** Transport refusals, alongside the domain codes of §2.4. */
export const strategyTransportCodes = [
  "session-expired",
  "account-changed",
  "forbidden",
  "rate-limited",
  "stale-generation",
  "stale-review",
  "stale-source",
  "command-outside-window",
  "link-conflict",
  "link-unavailable",
  "receipt-capacity",
  "proposal-unavailable",
  "proposal-exists",
  "contributor-unavailable",
  "guests-not-accepted",
  "guests-full",
  "guests-paused",
  "guest-check-failed",
  "expiry-shortened",
  "strategy-requests-unavailable",
  "account-unavailable",
  "invalid-request",
  "unexpected",
] as const;
export const strategyFailureCodes = [
  ...strategyErrorCodes,
  ...strategyTransportCodes,
] as const;
export type StrategyFailureCode = (typeof strategyFailureCodes)[number];

/** The token inside `#r=<token>`, or null for anything that is not a request link. */
export function readRequestToken(hash: string): string | null {
  if (!hash.startsWith(requestFragment)) return null;
  const token = hash.slice(requestFragment.length);
  return requestTokenPattern.test(token) ? token : null;
}

/** Built from the trusted request origin, never from a client-supplied host. */
export function strategyRequestUrl(origin: string, token: string) {
  if (!requestTokenPattern.test(token))
    throw new Error("strategy-request-token-invalid");
  return `${new URL(origin).origin}/r${requestFragment}${token}`;
}

export function newStrategyCommandId() {
  const timestamp = Date.now().toString(16).padStart(12, "0");
  return (
    timestamp.slice(0, 8) +
    "-" +
    timestamp.slice(8) +
    "-7" +
    crypto.randomUUID().slice(15)
  );
}

/**
 * The execution window `edenforge.strategy_request_command` enforces
 * (`interval '168 hours'` in migrations 0013 and 0014). A retry outside it is
 * refused as `command-outside-window`, so the client stops offering one.
 */
export const strategyCommandWindowMs = 168 * 60 * 60 * 1000;
/** The UUIDv7 timestamp a command's deadline is derived from, never the clock. */
export function strategyCommandTime(commandId: string) {
  return Number.parseInt(commandId.slice(0, 8) + commandId.slice(9, 13), 16);
}

/** Plain-language wording for every failure code the routes can return. */
export const strategyErrorMessages: Record<string, string> = {
  "request-unavailable": "That request is no longer available.",
  "request-closed": "This request is closed.",
  "snapshot-stale": "Your collection snapshot changed. Review it again.",
  "quota-exceeded": "You have made many changes today. Try again tomorrow.",
  "limit-reached": "You have reached the limit for open requests.",
  "command-conflict": "That attempt was already used for something else.",
  "command-expired":
    "This attempt is too old to repeat. Review and confirm again.",
  "request-exists": "That request already exists.",
  "revision-conflict": "This request changed. Review it, then try again.",
  "expiry-required": "Choose how long the request should stay open.",
  "expiry-shortened": "A request's end date cannot be brought forward.",
  "invalid-input":
    "Some of this cannot be saved. Check the fields and try again.",
  "payload-too-large": "This is too large to save. Shorten it and try again.",
  "video-invalid": "That video link is not supported.",
  "stale-review": "Your snapshot changed. Review the new one, then confirm.",
  "stale-source":
    "Your collection changed. Review the new snapshot, then confirm.",
  "stale-generation":
    "EdenForge was restored from a backup. Review the preview, then confirm.",
  "link-conflict": "This link already changed. Reload and try again.",
  "link-unavailable":
    "This link cannot be copied any more. Replace the link to get a new one.",
  "receipt-capacity":
    "Changes are paused for now because of recent activity. Try again later.",
  "session-expired": "Your session expired. Sign in again to continue.",
  "account-changed":
    "The signed-in account changed. Close this panel and review again.",
  "rate-limited": "Too many attempts. Try again in a minute.",
  forbidden: "This request was blocked. Reload the page and try again.",
  "strategy-requests-unavailable": "Requests aren't available right now.",
};
export const strategyContributorMessages: Record<string, string> = {
  "not-accepting": "This request is not accepting that right now.",
  "proposal-conflict": "This proposal changed. Reload it, then try again.",
  "proposal-exists": "That proposal already exists.",
  "proposal-unavailable": "That proposal is no longer available.",
  "contributor-unavailable": "That contributor is no longer available.",
  "guests-not-accepted":
    "They aren’t taking teams from guests now. Sign in to send yours.",
  "guests-full":
    "They can’t take more teams from guests right now. Sign in to send yours.",
  "guests-paused":
    "EdenForge can’t take more teams without an account today. Sign in to send yours, or try again tomorrow.",
  "guest-check-failed":
    "We couldn’t check that you’re a person. Reload the page and try again, or sign in to send it.",
};
Object.assign(strategyErrorMessages, strategyContributorMessages);

export const strategyErrorFallback =
  "Requests aren't available right now. Try again in a moment.";
