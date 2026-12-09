import { z } from "zod";
import { limits } from "./limits.ts";
import { requestTokenPattern } from "./api.ts";
import { hasInvalidText } from "./text.ts";

// Wire contract between the contributor UI and /api/strategy-requests/contributions.
// It is deliberately its own module: the requester contract in `api.ts` is what
// P5 builds against and nothing here changes it.

/**
 * Largest accepted body: an envelope at its ceiling plus the command envelope
 * and the alias. The database check on `strategy_proposals.content` is larger
 * still, so a body this route accepts can always be stored.
 */
export const maxContributorRequestBytes = limits.proposalBytes + 16 * 1024;

const proposalId = z.uuidv7().transform((value) => value.toLowerCase());
const requestId = proposalId;
const commandId = proposalId;
const revision = z.number().int().min(1).max(2_147_483_647);
const snapshotVersion = revision;
export const aliasSchema = z
  .string()
  .trim()
  .min(1)
  .max(limits.alias)
  .refine((value) => !hasInvalidText(value), "Invalid text encoding.");

const submit = z.strictObject({
  kind: z.literal("submit"),
  requestId,
  proposalId,
  /** The link capability. It travels in the body, never in a path or query. */
  token: z.string().regex(requestTokenPattern),
  expectedSnapshotVersion: snapshotVersion,
  alias: aliasSchema,
  /** Validated against the P1 envelope contract by the service, never here. */
  content: z.unknown(),
});
const revise = z.strictObject({
  kind: z.literal("revise"),
  requestId,
  proposalId,
  expectedRevision: revision,
  expectedSnapshotVersion: snapshotVersion,
  alias: aliasSchema,
  content: z.unknown(),
});
const withdraw = z.strictObject({
  kind: z.literal("withdraw"),
  requestId,
  proposalId,
  expectedRevision: revision,
});
export const contributorCommandSchema = z.strictObject({
  generation: z.uuid(),
  commandId,
  operation: z.discriminatedUnion("kind", [submit, revise, withdraw]),
});
export type ContributorCommand = z.infer<typeof contributorCommandSchema>;

export const contributorRequestSchema = z.strictObject({
  action: z.literal("command"),
  command: contributorCommandSchema,
});

export const contributorCommandResponseSchema = z.strictObject({
  generation: z.uuid(),
  commandId: z.uuid(),
  requestId: z.uuid(),
  proposalId: z.uuid(),
  /** Stable for the life of this request; it survives edits and withdrawal. */
  handle: z.number().int().positive(),
  revision,
  snapshotVersion,
  state: z.enum(["active", "withdrawn"]),
  changed: z.boolean(),
});

/**
 * The author's derived status. `not-shown` is one answer for a hidden proposal
 * and for a blocked identity, so neither can be told from the other.
 */
export const contributionStatusSchema = z.enum([
  "active",
  "not-shown",
  "withdrawn",
  "request-closed",
  "request-expired",
  "request-unavailable",
]);

export const contributionSchema = z.strictObject({
  proposalId: z.uuid(),
  requestId: z.uuid(),
  requestTitle: z.string(),
  requestStatus: z.enum(["open", "closed", "expired"]),
  requestSnapshotVersion: snapshotVersion,
  requestExpiresAt: z.iso.datetime(),
  handle: z.number().int().positive(),
  alias: z.string(),
  content: z.unknown(),
  snapshotVersion,
  revision,
  state: z.enum(["active", "withdrawn"]),
  status: contributionStatusSchema,
  /** The proposal was built on a snapshot the request has since replaced. */
  earlierSnapshot: z.boolean(),
  /** An edit is only possible while the request accepts one. */
  editable: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Contribution = z.infer<typeof contributionSchema>;

export const contributionsSchema = z.strictObject({
  generation: z.uuid(),
  contributions: z.array(contributionSchema),
  /** Pass as `before` to read the next page; null when the list is complete. */
  nextBefore: z.uuid().nullable(),
  perRequestLimit: z.number().int().positive(),
});
export type StrategyContributions = z.infer<typeof contributionsSchema>;

/**
 * The minimal authorized read that lets an author resume and rebase one of
 * their own proposals (P7).
 *
 * Access is derived from the proposal, not from possession of the original
 * link, so it survives a link replacement. The request material and the current
 * snapshot are present only while the request can still take an edit; a closed,
 * expired, withdrawn or unavailable one answers with the status alone. No
 * requester account, no capability material, no snapshot history and no other
 * contributor's proposal is ever part of this answer.
 */
export const contributionSnapshotSchema = z.strictObject({
  generation: z.uuid(),
  proposalId: z.uuid(),
  requestId: z.uuid(),
  requestTitle: z.string(),
  requestStatus: z.enum(["open", "closed", "expired"]),
  requestExpiresAt: z.iso.datetime(),
  requestSnapshotVersion: snapshotVersion,
  handle: z.number().int().positive(),
  alias: z.string(),
  /** The author's own stored envelope, ready to load back into the editor. */
  content: z.unknown(),
  snapshotVersion,
  revision,
  state: z.enum(["active", "withdrawn"]),
  status: contributionStatusSchema,
  earlierSnapshot: z.boolean(),
  editable: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Present only when `editable`; the one snapshot disclosed right now. */
  request: z
    .strictObject({
      description: z.string().nullable(),
      constraints: z.unknown(),
      videos: z.unknown(),
      snapshot: z.unknown(),
    })
    .nullable(),
});
export type ContributionSnapshot = z.infer<typeof contributionSnapshotSchema>;
