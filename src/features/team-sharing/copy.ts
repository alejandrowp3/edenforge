import { teamSchema, type Team } from "../team-builder/model.ts";
import type { PublicTeam } from "./projection.ts";

/**
 * An independent, editable team from a shared snapshot. The team and every assignment get new IDs; nothing
 * else about the source (owner, link, revision, receipts, Collection) exists in the projection to carry over.
 * Unknown catalog IDs stay as the historical references they are.
 */
export function copyPublicTeam(
  projection: PublicTeam,
  makeId: () => string,
): Team {
  return teamSchema.parse({
    version: 1,
    id: makeId(),
    name: projection.name,
    ...(projection.purpose ? { purpose: projection.purpose } : {}),
    ...(projection.strategyNotes
      ? { strategyNotes: projection.strategyNotes }
      : {}),
    slots: projection.slots.map(({ intent, assignment }) => ({
      ...(intent ? { intent } : {}),
      assignment: assignment
        ? {
            id: makeId(),
            formId: assignment.formId,
            ...(assignment.notes ? { notes: assignment.notes } : {}),
            ...(assignment.build ? { build: assignment.build } : {}),
          }
        : null,
    })),
    sidekicks: projection.sidekicks,
  });
}
