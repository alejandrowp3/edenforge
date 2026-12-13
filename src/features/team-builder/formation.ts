import type { Form } from "../catalog/schema.ts";
import { sidekickById } from "./sidekicks.ts";
import {
  positions,
  sidekickPositions,
  teamSchema,
  type Position,
  type SidekickPosition,
  type Team,
} from "./model.ts";

export type FormationIssue =
  | {
      kind: "conflict";
      code: "ordinary-identity";
      positions: [Position, Position];
      identityId: string;
    }
  | { kind: "warning"; code: "alter-identity"; positions: [Position, Position] }
  | {
      kind: "warning";
      code: "user-defined-sidekick";
      position: SidekickPosition;
    }
  | { kind: "warning"; code: "sidekick-assignment-unverified" }
  | {
      kind: "missing";
      code: "character-form";
      position: Position;
      formId: string;
    }
  | {
      kind: "missing";
      code: "sidekick-form";
      position: SidekickPosition;
      formId: string;
    };

type StructuralIssue = {
  kind: "structural";
  path: PropertyKey[];
  message: string;
};
export type CharacterCatalog = ReadonlyMap<string, Form>;
export type SidekickCatalog = ReadonlySet<string>;

export function formationIssues(
  team: Team,
  catalog: CharacterCatalog,
  sidekicks: SidekickCatalog,
): FormationIssue[] {
  const issues: FormationIssue[] = [];
  const seen = new Map<string, Position>();

  for (const position of positions) {
    const assignment = team.slots[position].assignment;
    if (!assignment) continue;
    const form = catalog.get(assignment.formId);
    if (!form) {
      issues.push({
        kind: "missing",
        code: "character-form",
        position,
        formId: assignment.formId,
      });
      continue;
    }
    const earlier = seen.get(form.identityId);
    if (earlier === undefined) {
      seen.set(form.identityId, position);
    } else if (form.style === "AC" || form.style === "AC AS") {
      issues.push({
        kind: "warning",
        code: "alter-identity",
        positions: [earlier, position],
      });
    } else {
      issues.push({
        kind: "conflict",
        code: "ordinary-identity",
        positions: [earlier, position],
        identityId: form.identityId,
      });
    }
  }

  for (const position of sidekickPositions) {
    const reference = team.sidekicks[position];
    if (reference?.kind === "user-defined") {
      issues.push({ kind: "warning", code: "user-defined-sidekick", position });
    } else if (reference && !sidekicks.has(reference.formId)) {
      issues.push({
        kind: "missing",
        code: "sidekick-form",
        position,
        formId: reference.formId,
      });
    }
  }

  // A Main with a Sub is the documented setup. A Sub on its own, or two styles of one Sidekick, is not verified.
  const { main, sub } = team.sidekicks;
  const identity = (reference: typeof main) =>
    reference?.kind === "catalog"
      ? sidekickById.get(reference.formId)?.identityId
      : undefined;
  if (
    sub &&
    (!main ||
      (identity(main) !== undefined && identity(main) === identity(sub)))
  ) {
    issues.push({ kind: "warning", code: "sidekick-assignment-unverified" });
  }
  return issues;
}

export function validateTeam(
  input: unknown,
  catalog: CharacterCatalog,
  sidekicks: SidekickCatalog,
):
  | { team: null; issues: StructuralIssue[] }
  | { team: Team; issues: FormationIssue[] } {
  const result = teamSchema.safeParse(input);
  if (!result.success) {
    return {
      team: null,
      issues: result.error.issues.map(({ path, message }) => ({
        kind: "structural",
        path,
        message,
      })),
    };
  }
  return {
    team: result.data,
    issues: formationIssues(result.data, catalog, sidekicks),
  };
}
