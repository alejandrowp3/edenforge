import { z } from "zod";
import candidateFile from "../../../data/sidekicks.candidates.v1.json" with { type: "json" };
import { stableId } from "../catalog/schema.ts";
import type { SidekickPosition, SidekickReference, Team } from "./model.ts";

const candidateSchema = z.strictObject({
  id: stableId,
  name: z.string().trim().min(1),
  style: z.literal("Another Style").optional(),
  identityId: stableId.optional(),
  availability: z.enum(["released", "historical"]),
  recruitability: z.enum(["unknown", "available", "ended"]),
  sources: z.array(z.url({ protocol: /^https?$/ })).min(1),
  ownerObservation: z.literal("batch-1").optional(),
  /** Set when the wiki splits this entry into several. The old ID keeps resolving for saved teams but is no longer offered. */
  replacedBy: z.array(stableId).min(1).optional(),
});
export type SidekickCandidate = z.infer<typeof candidateSchema>;

/** The candidate roster is incomplete. Assignment rules and recruitability are not verified. */
export const sidekickCandidates: readonly SidekickCandidate[] = z
  .strictObject({
    schemaVersion: z.literal(1),
    sidekicks: z.array(candidateSchema).min(1),
  })
  .parse(candidateFile).sidekicks;

/** What a picker offers: every candidate except a replaced entry, which stays only while it is the current choice. */
export const listedSidekicks = (current?: string): SidekickCandidate[] =>
  sidekickCandidates.filter(
    (candidate) => !candidate.replacedBy || candidate.id === current,
  );

export const sidekickById: ReadonlyMap<string, SidekickCandidate> = new Map(
  sidekickCandidates.map((candidate) => [candidate.id, candidate]),
);
export const sidekickIds: ReadonlySet<string> = new Set(sidekickById.keys());

export function sidekickName(reference: SidekickReference | null) {
  if (!reference) return null;
  if (reference.kind === "user-defined") {
    return reference.style
      ? `${reference.name} · ${reference.style}`
      : reference.name;
  }
  const candidate = sidekickById.get(reference.formId);
  if (!candidate) return "Unavailable Sidekick";
  return candidate.style
    ? `${candidate.name} · ${candidate.style}`
    : candidate.name;
}

/** Status line. Listed entries never claim recruitability or current availability. */
export function sidekickStatus(reference: SidekickReference | null) {
  if (!reference) return "Not set";
  if (reference.kind === "user-defined") return "Custom name · this team only";
  const candidate = sidekickById.get(reference.formId);
  if (!candidate) return "Not in the Sidekick list";
  if (candidate.replacedBy)
    return "Replaced by three entries. Choose Iridian (Attack), (Defense) or (Heal)";
  if (candidate.availability === "historical") return "Historical";
  return "Sidekick";
}

export const sameSidekick = (
  a: SidekickReference | null,
  b: SidekickReference | null,
) =>
  a?.kind === "catalog"
    ? b?.kind === "catalog" && a.formId === b.formId
    : a?.kind === "user-defined"
      ? b?.kind === "user-defined" && a.name === b.name && a.style === b.style
      : b === null;

export type SidekickPick =
  | { kind: "set" }
  | { kind: "same" }
  /** The same reference is in the other position: move it instead of duplicating it. */
  | {
      kind: "move";
      from: SidekickPosition;
      /** What the destination holds now: null moves, a reference is swapped back to `from`. */
      destination: SidekickReference | null;
    }
  /** Two styles of one Sidekick in both positions. The game rule is unverified. */
  | { kind: "both-styles"; other: SidekickPosition };

export function classifySidekickPick(
  team: Team,
  position: SidekickPosition,
  reference: SidekickReference,
): SidekickPick {
  if (sameSidekick(team.sidekicks[position], reference))
    return { kind: "same" };
  const other: SidekickPosition = position === "main" ? "sub" : "main";
  const there = team.sidekicks[other];
  if (sameSidekick(there, reference))
    return {
      kind: "move",
      from: other,
      destination: team.sidekicks[position],
    };
  if (
    there?.kind === "catalog" &&
    reference.kind === "catalog" &&
    sidekickById.get(there.formId)?.identityId !== undefined &&
    sidekickById.get(there.formId)?.identityId ===
      sidekickById.get(reference.formId)?.identityId
  ) {
    return { kind: "both-styles", other };
  }
  return { kind: "set" };
}
