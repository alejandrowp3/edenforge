import type { Form } from "../../catalog/schema.ts";
import {
  positions,
  type Position,
  type SidekickPosition,
  type SidekickReference,
  type Team,
} from "../../team-builder/model.ts";
import { classifyPick } from "../../team-builder/picks.ts";
import { classifySidekickPick } from "../../team-builder/sidekicks.ts";
import { limits } from "../limits.ts";
import {
  normalizeProposalDraft,
  proposalEnvelopeSchema,
  type ProposalEnvelope,
} from "../schema.ts";
import type { SnapshotIndex } from "./snapshot-index.ts";

/**
 * The quick-path draft of one proposal (P7). It holds catalog ids and the
 * author's own text only: never the requester's snapshot, never a capability.
 *
 * `kept` is whatever a loaded envelope carried that the quick path does not
 * edit (guidance, videos, slot intents, assignment notes, purpose). It is
 * carried through untouched, so editing an envelope never drops it.
 */
export type Draft = {
  slots: readonly (string | null)[];
  selected: Position;
  sidekicks: Record<SidekickPosition, SidekickReference | null>;
  name: string;
  explanation: string;
  alias: string;
  /** The snapshot version the author last reviewed this draft against. */
  reviewedVersion: number;
  kept: Kept;
};
export type Kept = {
  purpose?: string;
  intents: readonly (string | undefined)[];
  /** A note belongs to the character it was written for, so it is kept only while that form stays. */
  notes: readonly ({ formId: string; notes: string } | undefined)[];
  guidance?: ProposalEnvelope["guidance"];
  videos?: ProposalEnvelope["videos"];
};

export const teamNameLimit = 120;
export const explanationLimit = 4000;
const emptySlots = () => positions.map(() => null);

export function emptyDraft(reviewedVersion: number): Draft {
  return {
    slots: emptySlots(),
    selected: 0,
    sidekicks: { main: null, sub: null },
    name: "",
    explanation: "",
    alias: "",
    reviewedVersion,
    kept: {
      intents: positions.map(() => undefined),
      notes: positions.map(() => undefined),
    },
  };
}

/** Loads a stored envelope for editing. Nothing is dropped: what P7 cannot edit is kept as is. */
export function draftFromEnvelope(
  envelope: ProposalEnvelope,
  alias: string,
  reviewedVersion: number,
): Draft {
  const { team } = envelope;
  const generated = `Team by ${alias}`.slice(0, teamNameLimit);
  const slots = team.slots.map((slot) => slot.assignment?.formId ?? null);
  const first = slots.findIndex((slot) => slot === null);
  return {
    slots,
    selected: (first < 0 ? 0 : first) as Position,
    sidekicks: { main: team.sidekicks.main, sub: team.sidekicks.sub },
    // A name the server generated from the alias is not the author's own text.
    name: team.name === generated ? "" : team.name,
    explanation: team.strategyNotes ?? "",
    alias,
    reviewedVersion,
    kept: {
      ...(team.purpose ? { purpose: team.purpose } : {}),
      intents: team.slots.map((slot) => slot.intent),
      notes: team.slots.map((slot) =>
        slot.assignment?.notes
          ? { formId: slot.assignment.formId, notes: slot.assignment.notes }
          : undefined,
      ),
      ...(envelope.guidance ? { guidance: envelope.guidance } : {}),
      ...(envelope.videos ? { videos: envelope.videos } : {}),
    },
  };
}

const teamOf = (draft: Draft): Team =>
  ({
    version: 1,
    id: "draft",
    name: "draft",
    slots: draft.slots.map((formId, index) => ({
      assignment: formId ? { id: `slot-${index}`, formId } : null,
    })),
    sidekicks: draft.sidekicks,
  }) as Team;

export type PickResult =
  | { kind: "placed"; position: Position }
  | { kind: "replaced"; position: Position; previous: string }
  | { kind: "removed"; position: Position }
  /** Another style of an Alter elsewhere: allowed, the game rule is unverified. */
  | { kind: "alter-warning"; position: Position; other: Position }
  /** Another style of an ordinary identity elsewhere: refused, nothing changed. */
  | { kind: "conflict"; other: Position };

export type DraftAction =
  | { type: "select"; position: Position }
  | { type: "pick"; formId: string; catalog: ReadonlyMap<string, Form> }
  | { type: "remove"; position: Position }
  | { type: "clear" }
  | {
      type: "sidekick";
      position: SidekickPosition;
      reference: SidekickReference | null;
    }
  | { type: "text"; field: "name" | "explanation" | "alias"; value: string }
  | { type: "reviewed"; version: number }
  | { type: "replace"; draft: Draft };

const withSlot = (draft: Draft, position: Position, formId: string | null) =>
  draft.slots.map((slot, index) => (index === position ? formId : slot));

/** What choosing a form does, using the Team Builder's own pick rules. */
export function pick(
  draft: Draft,
  formId: string,
  catalog: ReadonlyMap<string, Form>,
): { draft: Draft; result: PickResult } {
  const at = draft.slots.indexOf(formId);
  // The same tile again takes it out, as in the approved prototype.
  if (at >= 0) {
    const position = at as Position;
    return {
      draft: {
        ...draft,
        slots: withSlot(draft, position, null),
        selected: position,
      },
      result: { kind: "removed", position },
    };
  }
  const target = draft.selected;
  const previous = draft.slots[target];
  const outcome = classifyPick(teamOf(draft), target, formId, catalog);
  if (outcome.kind === "identity-conflict")
    return { draft, result: { kind: "conflict", other: outcome.at } };
  const slots = withSlot(draft, target, formId);
  const next = slots.indexOf(null);
  const placed: Draft = {
    ...draft,
    slots,
    // Filling an empty slot moves on to the next empty one; a replacement stays put.
    selected: !previous && next >= 0 ? (next as Position) : target,
  };
  if (outcome.kind === "alter-style")
    return {
      draft: placed,
      result: { kind: "alter-warning", position: target, other: outcome.at },
    };
  return {
    draft: placed,
    result: previous
      ? { kind: "replaced", position: target, previous }
      : { kind: "placed", position: target },
  };
}

export type SidekickResult =
  | { kind: "set" | "same" | "cleared" }
  | { kind: "moved"; from: SidekickPosition }
  /** Two styles of one Sidekick in both positions: allowed, the game rule is unverified. */
  | { kind: "both-styles" };

/** Sidekicks follow the Team Builder rules: a reference is moved rather than duplicated. */
export function chooseSidekick(
  draft: Draft,
  position: SidekickPosition,
  reference: SidekickReference | null,
): { draft: Draft; result: SidekickResult } {
  if (reference === null)
    return {
      draft: { ...draft, sidekicks: { ...draft.sidekicks, [position]: null } },
      result: { kind: "cleared" },
    };
  const outcome = classifySidekickPick(teamOf(draft), position, reference);
  if (outcome.kind === "same") return { draft, result: { kind: "same" } };
  if (outcome.kind === "move")
    return {
      draft: {
        ...draft,
        sidekicks: {
          ...draft.sidekicks,
          [position]: reference,
          [outcome.from]: outcome.destination,
        } as Draft["sidekicks"],
      },
      result: { kind: "moved", from: outcome.from },
    };
  return {
    draft: {
      ...draft,
      sidekicks: { ...draft.sidekicks, [position]: reference },
    },
    result: { kind: outcome.kind === "both-styles" ? "both-styles" : "set" },
  };
}

export function draftReducer(draft: Draft, action: DraftAction): Draft {
  switch (action.type) {
    case "select":
      return { ...draft, selected: action.position };
    case "pick":
      return pick(draft, action.formId, action.catalog).draft;
    case "remove":
      return {
        ...draft,
        slots: withSlot(draft, action.position, null),
        selected: action.position,
      };
    case "clear":
      return { ...draft, slots: emptySlots(), selected: 0 };
    case "sidekick":
      return chooseSidekick(draft, action.position, action.reference).draft;
    case "text":
      return { ...draft, [action.field]: action.value };
    case "reviewed":
      return { ...draft, reviewedVersion: action.version };
    case "replace":
      return action.draft;
  }
}

export const filledCount = (draft: Draft) =>
  draft.slots.filter((slot) => slot !== null).length;

/**
 * Selections the current snapshot no longer lists as shared. They are kept,
 * never silently swapped or dropped: the author decides, and the draft cannot be
 * sent until they confirm they reviewed it against this version.
 */
export function affectedSelections(draft: Draft, index: SnapshotIndex) {
  return draft.slots.flatMap((formId, position) =>
    formId && !index.forms.has(formId)
      ? [{ position: position as Position, formId }]
      : [],
  );
}

export const needsReview = (draft: Draft, index: SnapshotIndex) =>
  draft.reviewedVersion !== index.version;

export type EnvelopeProblem = "no-character" | "no-alias" | "invalid";

/** The P1 envelope for this draft, normalized and validated exactly as the server will. */
export function buildEnvelope(
  draft: Draft,
):
  | { ok: true; envelope: ProposalEnvelope; alias: string }
  | { ok: false; problem: EnvelopeProblem } {
  if (filledCount(draft) === 0) return { ok: false, problem: "no-character" };
  const alias = draft.alias.trim();
  if (!alias || alias.length > limits.alias)
    return { ok: false, problem: "no-alias" };
  const name = draft.name.trim() || `Team by ${alias}`.slice(0, teamNameLimit);
  const explanation = draft.explanation.trim();
  const { kept } = draft;
  const candidate = {
    version: 1,
    team: {
      version: 1,
      name,
      ...(kept.purpose ? { purpose: kept.purpose } : {}),
      ...(explanation ? { strategyNotes: explanation } : {}),
      slots: draft.slots.map((formId, index) => {
        const intent = kept.intents[index];
        const note = kept.notes[index];
        return {
          ...(intent ? { intent } : {}),
          assignment: formId
            ? {
                formId,
                ...(note && note.formId === formId
                  ? { notes: note.notes }
                  : {}),
              }
            : null,
        };
      }),
      sidekicks: draft.sidekicks,
    },
    ...(kept.guidance ? { guidance: kept.guidance } : {}),
    ...(kept.videos ? { videos: kept.videos } : {}),
  };
  const parsed = proposalEnvelopeSchema.safeParse(
    normalizeProposalDraft(candidate),
  );
  return parsed.success
    ? { ok: true, envelope: parsed.data, alias }
    : { ok: false, problem: "invalid" };
}
