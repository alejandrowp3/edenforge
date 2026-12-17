import { z } from "zod";
import { stableId } from "../catalog/schema.ts";
import { buildSchema } from "./build.ts";

// Provisional defensive ceiling; publication quotas and final limits require measurement.
export const maxTeamBytes = 81_920;

export const frontlinePositions = [0, 1, 2, 3] as const;
export const reservePositions = [4, 5] as const;
export const positions = [...frontlinePositions, ...reservePositions] as const;
export type Position = (typeof positions)[number];

export const sidekickPositions = ["main", "sub"] as const;
export type SidekickPosition = (typeof sidekickPositions)[number];

export const assignmentSchema = z.strictObject({
  id: stableId,
  formId: stableId,
  notes: z.string().trim().min(1).max(1000).optional(),
  build: buildSchema.optional(),
});
export const slotSchema = z.strictObject({
  intent: z.string().trim().min(1).max(120).optional(),
  assignment: assignmentSchema.nullable(),
});

// User-defined labels are team-local references and never resolve as catalog IDs.
export const sidekickReferenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("catalog"), formId: stableId }),
  z.strictObject({
    kind: z.literal("user-defined"),
    name: z.string().trim().min(1).max(120),
    style: z.string().trim().min(1).max(120).optional(),
  }),
]);

export const teamSchema = z
  .strictObject({
    version: z.literal(1),
    id: stableId,
    name: z.string().trim().min(1).max(120),
    purpose: z.string().trim().min(1).max(120).optional(),
    strategyNotes: z.string().trim().min(1).max(4000).optional(),
    slots: z.tuple([
      slotSchema,
      slotSchema,
      slotSchema,
      slotSchema,
      slotSchema,
      slotSchema,
    ]),
    sidekicks: z.strictObject({
      main: sidekickReferenceSchema.nullable(),
      sub: sidekickReferenceSchema.nullable(),
    }),
  })
  .superRefine((team, ctx) => {
    const { slots } = team;
    // A team that cannot be shared is not a valid team. The public snapshot is made of the same fields minus IDs,
    // so measuring the stored JSON is a safe upper bound, whatever the characters (JSON escapes some to six bytes).
    if (
      new TextEncoder().encode(JSON.stringify(team)).byteLength > maxTeamBytes
    )
      ctx.addIssue({
        code: "custom",
        message:
          "This team is too large to share. Shorten the notes or the builds.",
      });
    const ids = new Set<string>();
    for (const [index, { assignment }] of slots.entries()) {
      if (!assignment) continue;
      if (ids.has(assignment.id)) {
        ctx.addIssue({
          code: "custom",
          message: "Duplicate assignment ID.",
          path: ["slots", index, "assignment", "id"],
        });
      }
      ids.add(assignment.id);
    }
  });

export type Team = z.infer<typeof teamSchema>;
export type Assignment = z.infer<typeof assignmentSchema>;
export type SidekickReference = z.infer<typeof sidekickReferenceSchema>;
