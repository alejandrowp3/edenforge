import { z } from "zod";
import { limits } from "./limits.ts";

// Wire contract between the requester's review surface and the proposal,
// moderation and contributor routes under /api/strategy-requests/[id]. It is
// additive: the P3 requester contract in `api.ts` is untouched.

/** A moderation or marker body carries identifiers and revisions only. */
export const maxReviewRequestBytes = 4 * 1024;

const proposalId = z.uuidv7().transform((value) => value.toLowerCase());
const requestId = proposalId;
const commandId = proposalId;
const revision = z.number().int().min(1).max(2_147_483_647);
const snapshotVersion = revision;
const handle = z.number().int().positive();

export const proposalFilters = ["all", "new", "hidden"] as const;
export const proposalFilterSchema = z.enum(proposalFilters);
export type ProposalFilter = (typeof proposalFilters)[number];

/**
 * One proposal as its requester sees it.
 *
 * It carries the stable per-request handle and the alias the author chose, and
 * never the author's account, provider identity or anything derived from them.
 */
export const requestProposalSchema = z.strictObject({
  proposalId: z.uuid(),
  handle,
  /** Sent without an account: the alias is one EdenForge gave them. */
  guest: z.boolean(),
  alias: z.string(),
  content: z.unknown(),
  snapshotVersion,
  revision,
  state: z.enum(["active", "withdrawn"]),
  /** Built on a snapshot this request has since replaced. */
  earlierSnapshot: z.boolean(),
  unread: z.boolean(),
  seenRevision: z.number().int().nonnegative(),
  /**
   * The requester saved this revision once. It records that a save happened,
   * never that an independent saved team still exists: the copy itself, and
   * its own lifetime, belong to Save to my teams.
   */
  savedRevision: revision.nullable(),
  savedAt: z.iso.datetime().nullable(),
  hidden: z.boolean(),
  blocked: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type RequestProposal = z.infer<typeof requestProposalSchema>;

export const requestProposalsSchema = z.strictObject({
  generation: z.uuid(),
  requestId: z.uuid(),
  revision,
  snapshotVersion,
  filter: proposalFilterSchema,
  proposals: z.array(requestProposalSchema),
  nextBefore: z.uuid().nullable(),
  activeLimit: z.number().int().positive(),
  perContributorLimit: z.number().int().positive(),
});
export type RequestProposals = z.infer<typeof requestProposalsSchema>;

/** The moderation roster: handles, the aliases they have used, and blocks. */
export const requestContributorSchema = z.strictObject({
  handle,
  guest: z.boolean(),
  alias: z.string().nullable(),
  aliasHistory: z.array(z.string().max(limits.alias)).max(3),
  blocked: z.boolean(),
  blockedAt: z.iso.datetime().nullable(),
  proposals: z.number().int().nonnegative(),
  firstSeenAt: z.iso.datetime(),
});
export const requestContributorsSchema = z.strictObject({
  generation: z.uuid(),
  requestId: z.uuid(),
  revision,
  contributors: z.array(requestContributorSchema),
});
export type RequestContributors = z.infer<typeof requestContributorsSchema>;

const hide = z.strictObject({
  kind: z.literal("hide"),
  requestId,
  proposalId,
  expectedRevision: revision,
});
const restore = hide.extend({ kind: z.literal("restore") });
/** Moderation of an identity names a handle, never an account identifier. */
const block = z.strictObject({
  kind: z.literal("block"),
  requestId,
  handle,
  expectedRevision: revision,
});
const unblock = block.extend({ kind: z.literal("unblock") });
const seen = z.strictObject({
  kind: z.literal("seen"),
  requestId,
  proposalId,
  /** The proposal revision that was read; it never moves a watermark back. */
  revision,
});
const save = seen.extend({ kind: z.literal("save") });

export const reviewCommandSchema = z.strictObject({
  generation: z.uuid(),
  commandId,
  operation: z.discriminatedUnion("kind", [
    hide,
    restore,
    block,
    unblock,
    seen,
    save,
  ]),
});
export type ReviewCommand = z.infer<typeof reviewCommandSchema>;
export const reviewRequestSchema = z.strictObject({
  action: z.literal("command"),
  command: reviewCommandSchema,
});

export const reviewCommandResponseSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.enum(["hide", "restore", "block", "unblock"]),
    generation: z.uuid(),
    commandId: z.uuid(),
    requestId: z.uuid(),
    revision,
    snapshotVersion,
    linkGeneration: revision,
  }),
  z.strictObject({
    kind: z.enum(["seen", "save"]),
    generation: z.uuid(),
    commandId: z.uuid(),
    requestId: z.uuid(),
    proposalId: z.uuid(),
    revision,
    seenRevision: z.number().int().nonnegative(),
    savedRevision: revision.nullable(),
    savedAt: z.iso.datetime().nullable(),
    changed: z.boolean(),
  }),
]);
export type ReviewCommandResponse = z.infer<typeof reviewCommandResponseSchema>;
