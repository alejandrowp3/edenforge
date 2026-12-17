import { z } from "zod";
import { stableId } from "../catalog/schema.ts";
import { buildSchema, isEmptyBuild } from "../team-builder/build.ts";
import { teamSchema } from "../team-builder/model.ts";

// Provisional defensive ceiling; publication quotas and final limits require measurement.
export const maxPublicTeamBytes = 81_920;

const publicSidekickReference = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("catalog"), formId: stableId }),
  z.strictObject({
    kind: z.literal("user-defined"),
    name: z.string().trim().min(1).max(120),
    style: z.string().trim().min(1).max(120).optional(),
  }),
]);

const publicAssignment = z.strictObject({
  formId: stableId,
  notes: z.string().trim().min(1).max(1000).optional(),
  // Build references carry catalog IDs and typed names only, so the stored shape is also the public one.
  build: buildSchema.optional(),
});
const publicSlot = z.strictObject({
  intent: z.string().trim().min(1).max(120).optional(),
  assignment: publicAssignment.nullable(),
});
export const publicTeamSchema = z
  .strictObject({
    version: z.literal(1),
    name: z.string().trim().min(1).max(120),
    purpose: z.string().trim().min(1).max(120).optional(),
    strategyNotes: z.string().trim().min(1).max(4000).optional(),
    slots: z.tuple([
      publicSlot,
      publicSlot,
      publicSlot,
      publicSlot,
      publicSlot,
      publicSlot,
    ]),
    sidekicks: z.strictObject({
      main: publicSidekickReference.nullable(),
      sub: publicSidekickReference.nullable(),
    }),
  })
  .superRefine((value, context) => {
    const invalidText = (input: unknown): boolean =>
      typeof input === "string"
        ? input.includes("\0")
        : Array.isArray(input)
          ? input.some(invalidText)
          : input !== null && typeof input === "object"
            ? Object.values(input).some(invalidText)
            : false;
    if (invalidText(value))
      context.addIssue({
        code: "custom",
        message: "Public text cannot contain null characters.",
      });
    if (
      new TextEncoder().encode(JSON.stringify(value)).byteLength >
      maxPublicTeamBytes
    ) {
      context.addIssue({
        code: "custom",
        message: "Public team exceeds the provisional size limit.",
      });
    }
  });

export type PublicTeam = z.infer<typeof publicTeamSchema>;

// Pick the public fields explicitly; no internal identifier or collection data is copied.
export function projectPublicTeam(input: unknown): PublicTeam {
  const team = teamSchema.parse(input);
  const sidekick = (value: typeof team.sidekicks.main) =>
    value === null
      ? null
      : value.kind === "catalog"
        ? { kind: "catalog" as const, formId: value.formId }
        : {
            kind: "user-defined" as const,
            name: value.name,
            ...(value.style ? { style: value.style } : {}),
          };
  return publicTeamSchema.parse({
    version: 1,
    name: team.name,
    ...(team.purpose ? { purpose: team.purpose } : {}),
    ...(team.strategyNotes ? { strategyNotes: team.strategyNotes } : {}),
    slots: team.slots.map(({ intent, assignment }) => ({
      ...(intent ? { intent } : {}),
      assignment:
        assignment === null
          ? null
          : {
              formId: assignment.formId,
              ...(assignment.notes ? { notes: assignment.notes } : {}),
              ...(isEmptyBuild(assignment.build)
                ? {}
                : { build: assignment.build }),
            },
    })),
    sidekicks: {
      main: sidekick(team.sidekicks.main),
      sub: sidekick(team.sidekicks.sub),
    },
  });
}
