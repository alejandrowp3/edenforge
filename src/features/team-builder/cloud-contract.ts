import { z } from "zod";
import { stableId } from "../catalog/schema.ts";
import { shareTokenPattern } from "../team-sharing/api.ts";
import { buildSchema } from "./build.ts";
import { maxGuestTeams } from "./library.ts";
import {
  assignmentSchema,
  sidekickReferenceSchema,
  slotSchema,
  teamSchema,
} from "./model.ts";

export const maxTeamBytes = 81_920;
export const maxTeamRequestBytes = 532_480; // Guest envelope plus bounded API metadata.
export const teamReceiptLimit = 256;
export const teamDeletionReserve = maxGuestTeams;
export const teamCommandWindowMs = 7 * 24 * 60 * 60 * 1000;
export const teamCommandFutureMs = 60_000;
const position = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);
const side = z.enum(["main", "sub"]);
const reference = sidekickReferenceSchema.nullable();
const name = z.string().trim().min(1).max(120);
const note = z.string().trim().min(1).max(1000);
const intent = name;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const moveSlots = z.tuple([
  slotSchema,
  slotSchema,
  slotSchema,
  slotSchema,
  slotSchema,
  slotSchema,
]);
const edit = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("details"),
    details: z.strictObject({
      name: name.optional(),
      purpose: name.nullable().optional(),
      strategyNotes: z.string().trim().min(1).max(4000).nullable().optional(),
    }),
  }),
  z.strictObject({
    kind: z.literal("assign"),
    position,
    formId: stableId,
    notes: note.optional(),
    expected: assignmentSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal("style"),
    position,
    formId: stableId,
    expected: assignmentSchema,
  }),
  z.strictObject({
    kind: z.literal("remove"),
    position,
    expected: assignmentSchema,
  }),
  z.strictObject({
    kind: z.literal("notes"),
    position,
    expected: assignmentSchema,
    notes: note.optional(),
  }),
  z.strictObject({
    kind: z.literal("build"),
    position,
    expected: assignmentSchema,
    build: buildSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("intent"),
    position,
    intent: intent.optional(),
  }),
  z.strictObject({
    kind: z.literal("move"),
    from: position,
    to: position,
    method: z.enum(["move", "swap", "reorder"]),
    expected: moveSlots,
  }),
  z.strictObject({
    kind: z.literal("sidekick"),
    position: side,
    reference,
    expected: reference,
  }),
  z.strictObject({
    kind: z.literal("moveSidekick"),
    from: side,
    expectedFrom: sidekickReferenceSchema,
    expectedTo: reference,
    method: z.enum(["move", "swap"]),
  }),
]);
const current = {
  teamId: z.uuid(),
  revision: z.number().int().min(1).max(2147483647),
};
const operation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("create"), name }),
  z.strictObject({ kind: z.literal("edit"), ...current, edit }),
  z.strictObject({ kind: z.literal("delete"), ...current }),
  z.strictObject({
    kind: z.literal("duplicate"),
    ...current,
    name: name.optional(),
  }),
  // A shared team resolved again on the server inside the command's own transaction.
  z.strictObject({
    kind: z.literal("import-share"),
    token: z.string().regex(shareTokenPattern),
  }),
  // Save to my teams (P9b): a proposal resolved again on the server, inside the command's own transaction,
  // from the requester's own request. The client names the revision it decided on, never its content.
  z.strictObject({
    kind: z.literal("import-proposal"),
    requestId: z.uuid(),
    proposalId: z.uuid(),
    revision: z.number().int().min(1).max(2147483647),
    /** Present only to make a copy of a revision whose earlier copy was deleted. */
    confirmation: digest.optional(),
  }),
  z.strictObject({
    kind: z.literal("copy-guest"),
    libraryId: stableId,
    teams: z
      .array(
        z.strictObject({
          revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
          team: teamSchema,
        }),
      )
      .min(1)
      .max(maxGuestTeams),
    confirmation: digest.optional(),
  }),
]);
export const teamCommandSchema = z.strictObject({
  generation: z.uuid(),
  commandId: z.uuidv7().transform((value) => value.toLowerCase()),
  operation,
});
export type TeamCommand = z.infer<typeof teamCommandSchema>;
export type CloudTeamEdit = z.infer<typeof edit>;

export function teamCommandTime(id: string) {
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
