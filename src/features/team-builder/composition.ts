import type { Form } from "../catalog/schema.ts";
import {
  pointsFor,
  progressFor,
  type Collection,
} from "../collection/model.ts";
import type { CharacterCatalog } from "./formation.ts";
import { frontlinePositions, positions, type Team } from "./model.ts";

export type CollectionAvailability =
  | { status: "available"; collection: Collection }
  /** `loading` while the collection is on its way: too soon to say that anything is unknown. */
  | { status: "unavailable"; loading?: boolean };

export type TeamOwnership =
  "owned" | "unowned" | "not-recorded" | "unknown" | "loading";

export function summarizeTeam(
  team: Team,
  catalog: CharacterCatalog,
  source: CollectionAvailability,
) {
  const collection = source.status === "available" ? source.collection : null;
  const elements: Partial<Record<Form["elements"][number], number>> = {};
  const weapons: Partial<Record<NonNullable<Form["weapon"]>, number>> = {};
  const points = {
    light: { subtotal: 0, knownIdentities: 0 },
    shadow: { subtotal: 0, knownIdentities: 0 },
  };
  let filledFrontline = 0;
  let filledReserves = 0;
  let missingProgressionCount = 0;
  let missingElementCount = 0;
  let missingWeaponCount = 0;

  // Alignment is identity metadata. A second selected form can supply a missing alignment.
  const identities = new Map<string, Form["lightShadow"]>();
  const unresolvedForms = new Set<string>();
  const assignments = positions.flatMap((position) => {
    const assignment = team.slots[position].assignment;
    if (!assignment) return [];
    if (position < frontlinePositions.length) filledFrontline++;
    else filledReserves++;

    const form = catalog.get(assignment.formId);
    const progress = collection
      ? progressFor(collection, assignment.formId)
      : undefined;
    const tags = new Set(form?.elements);
    if (!tags.size) missingElementCount++;
    for (const element of tags)
      elements[element] = (elements[element] ?? 0) + 1;

    const weapon = form?.weapon;
    if (weapon) weapons[weapon] = (weapons[weapon] ?? 0) + 1;
    else missingWeaponCount++;

    if (form) {
      identities.set(
        form.identityId,
        form.lightShadow ?? identities.get(form.identityId),
      );
    } else {
      unresolvedForms.add(assignment.formId);
    }
    const ownership: TeamOwnership = progress
      ? progress.owned
        ? "owned"
        : "unowned"
      : collection && form
        ? "not-recorded"
        : form && source.status === "unavailable" && source.loading
          ? "loading"
          : "unknown";
    return [
      {
        position,
        formId: assignment.formId,
        identityId: form?.identityId,
        ownership,
        stellarEligible: form?.stellar,
        stellarRecorded: progress?.stellar,
      },
    ] as const;
  });

  for (const [identityId, alignment] of identities) {
    const recorded = collection ? pointsFor(collection, identityId) : undefined;
    if (alignment === undefined || recorded === undefined) {
      missingProgressionCount++;
    } else {
      points[alignment].subtotal += recorded;
      points[alignment].knownIdentities++;
    }
  }
  return {
    collectionStatus: source.status,
    filledFrontline,
    filledReserves,
    elements,
    weapons,
    missingElementCount,
    missingWeaponCount,
    points,
    missingProgressionCount: missingProgressionCount + unresolvedForms.size,
    assignments,
  };
}
