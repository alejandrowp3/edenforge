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
import type { VideoReference } from "../video.ts";
import type { Phase } from "../guidance/operations.ts";
import type { PublicTeam } from "../../team-sharing/projection.ts";
import { isEmptyBuild, type Build } from "../../team-builder/build.ts";
import { teamGear, type Gear } from "../gear.ts";
import type { SnapshotIndex } from "./snapshot-index.ts";

/**
 * The quick-path draft of one proposal (P7). It holds catalog ids and the
 * author's own text only: never the requester's snapshot, never a capability.
 *
 * `kept` is whatever a loaded envelope carried beyond the quick-path fields
 * (slot intents, assignment notes, purpose, and the guidance and videos P8-B
 * edits). It is carried through, so editing an envelope never drops it.
 *
 * `guidanceBase` is the formation the guidance was last reviewed against
 * (P8-B gate A). Steps refer to formation slots, never to characters: when a
 * slot a step refers to holds someone else now, the step is marked and the
 * author reviews it before sending. Nothing is remapped.
 */
export type Draft = {
  slots: readonly (string | null)[];
  selected: Position;
  sidekicks: Record<SidekickPosition, SidekickReference | null>;
  name: string;
  explanation: string;
  /** Weapons, badges and Grastas, by character. Optional: a team of characters is a whole proposal. */
  gear: Gear;
  alias: string;
  /** The snapshot version the author last reviewed this draft against. */
  reviewedVersion: number;
  kept: Kept;
  guidanceBase: readonly (string | null)[];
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
    gear: {},
    alias: "",
    reviewedVersion,
    kept: {
      intents: positions.map(() => undefined),
      notes: positions.map(() => undefined),
    },
    guidanceBase: emptySlots(),
  };
}

/** What a team is called when whoever sends it gives it no name. */
export const teamNameFor = (alias: string) =>
  `Team by ${alias}`.slice(0, teamNameLimit);

/** Loads a stored envelope for editing. Nothing is dropped: what P7 cannot edit is kept as is. */
export function draftFromEnvelope(
  envelope: ProposalEnvelope,
  alias: string,
  reviewedVersion: number,
): Draft {
  const { team } = envelope;
  const generated = teamNameFor(alias);
  const slots = team.slots.map((slot) => slot.assignment?.formId ?? null);
  const first = slots.findIndex((slot) => slot === null);
  return {
    slots,
    selected: (first < 0 ? 0 : first) as Position,
    sidekicks: { main: team.sidekicks.main, sub: team.sidekicks.sub },
    // A name the server generated from the alias is not the author's own text.
    name: team.name === generated ? "" : team.name,
    explanation: team.strategyNotes ?? "",
    // Whole, not plain: what another client wrote in it is not dropped by editing the team here.
    gear: Object.fromEntries(
      team.slots.flatMap(({ assignment }) =>
        assignment?.build ? [[assignment.formId, assignment.build]] : [],
      ),
    ),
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
    // The saved guidance was written for the saved formation.
    guidanceBase: slots,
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

/** What tapping a character on the request page does. */
export type TapResult =
  | { kind: "placed" | "removed"; position: Position }
  /** This one takes the place of another: another style of the same character, or whoever was in the place asked for. */
  | { kind: "swapped"; position: Position; previous: string }
  /** Nothing changed: all six positions are taken. */
  | { kind: "full" };

export type DraftAction =
  | { type: "select"; position: Position }
  | { type: "pick"; formId: string; catalog: ReadonlyMap<string, Form> }
  | { type: "remove"; position: Position }
  | { type: "clear" }
  /** Put the requester's own team in the formation, to change it from there. */
  | { type: "start"; team: PublicTeam }
  | {
      type: "sidekick";
      position: SidekickPosition;
      reference: SidekickReference | null;
    }
  | { type: "text"; field: "name" | "explanation" | "alias"; value: string }
  | { type: "gear"; formId: string; build: Build | undefined }
  | { type: "reviewed"; version: number }
  | { type: "guidance"; phases: Phase[] }
  | { type: "videos"; videos: VideoReference[] }
  /** The author reviewed the guidance against the formation as it is now. */
  | { type: "guidance-reviewed" }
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

/** Trades what two positions hold. A note goes with its character; a role stays with its position. */
export function trade(draft: Draft, from: Position, to: Position): Draft {
  const swap = <T>(list: readonly T[]) =>
    list.map((item, i) =>
      i === from ? list[to] : i === to ? list[from] : item,
    );
  const slots = swap(draft.slots);
  const next = slots.indexOf(null);
  return {
    ...draft,
    slots,
    selected: next < 0 ? to : (next as Position),
    kept: { ...draft.kept, notes: swap(draft.kept.notes) },
  };
}

/**
 * One tap puts a character in the first free position, takes them out again, or trades one style of a character for
 * another. Nothing has to be selected first, and nobody is pushed out of a full team unless their `place` was asked for.
 */
export function tap(
  draft: Draft,
  formId: string,
  catalog: ReadonlyMap<string, Form>,
  place?: Position,
): { draft: Draft; result: TapResult } {
  const inTeam = draft.slots.indexOf(formId);
  if (inTeam >= 0) {
    const position = inTeam as Position;
    return {
      draft: {
        ...draft,
        slots: withSlot(draft, position, null),
        selected: position,
      },
      result: { kind: "removed", position },
    };
  }
  const free = draft.slots.indexOf(null);
  const target = place ?? ((free < 0 ? 0 : free) as Position);
  const outcome = classifyPick(teamOf(draft), target, formId, catalog);
  const twin =
    outcome.kind === "identity-conflict"
      ? outcome.at
      : outcome.kind === "style-replace"
        ? target
        : null;
  if (twin !== null) {
    const restyled = { ...draft, slots: withSlot(draft, twin, formId) };
    // The place asked for still counts: whoever was there trades with the style that left.
    const position = place ?? twin;
    return {
      draft: position === twin ? restyled : trade(restyled, twin, position),
      result: { kind: "swapped", position, previous: draft.slots[twin]! },
    };
  }
  if (free < 0 && place === undefined)
    return { draft, result: { kind: "full" } };
  const previous = draft.slots[target];
  const slots = withSlot(draft, target, formId);
  const next = slots.indexOf(null);
  return {
    draft: {
      ...draft,
      slots,
      selected: next < 0 ? target : (next as Position),
    },
    result: previous
      ? { kind: "swapped", position: target, previous }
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

/** Slots at least one guidance step refers to. */
export function referencedSlots(draft: Pick<Draft, "kept">): Set<number> {
  const out = new Set<number>();
  for (const phase of draft.kept.guidance?.phases ?? [])
    for (const step of phase.steps)
      for (const slot of step.actors ?? []) out.add(slot);
  return out;
}

/**
 * Gate A baseline: a slot keeps its reviewed character only while a step kept
 * referring to it through the change. Guidance written now is written for the
 * formation as it is now, and a slot no step refers to cannot need a review.
 */
function followBaseline(before: Draft, after: Draft): Draft {
  const was = referencedSlots(before);
  const is = referencedSlots(after);
  const base = after.slots.map((formId, slot) =>
    was.has(slot) && is.has(slot)
      ? (before.guidanceBase[slot] ?? null)
      : formId,
  );
  return base.every(
    (formId, slot) => formId === (after.guidanceBase[slot] ?? null),
  )
    ? after
    : { ...after, guidanceBase: base };
}

export function draftReducer(draft: Draft, action: DraftAction): Draft {
  if (action.type === "replace" || action.type === "guidance-reviewed")
    return reduce(draft, action);
  const next = reduce(draft, action);
  return next === draft ? draft : followBaseline(draft, next);
}

function reduce(draft: Draft, action: DraftAction): Draft {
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
    case "start":
      return {
        ...draft,
        slots: action.team.slots.map((slot) => slot.assignment?.formId ?? null),
        // Sidekicks the helper already chose are theirs, not something to overwrite.
        sidekicks:
          draft.sidekicks.main || draft.sidekicks.sub
            ? draft.sidekicks
            : action.team.sidekicks,
        // They change what needs changing instead of filling in again what is already equipped.
        gear: { ...draft.gear, ...teamGear(action.team) },
        selected: 0,
      };
    case "sidekick":
      return chooseSidekick(draft, action.position, action.reference).draft;
    case "text":
      return { ...draft, [action.field]: action.value };
    case "gear": {
      const gear = { ...draft.gear };
      if (action.build && !isEmptyBuild(action.build))
        gear[action.formId] = action.build;
      else delete gear[action.formId];
      return { ...draft, gear };
    }
    case "reviewed":
      return { ...draft, reviewedVersion: action.version };
    case "guidance":
      return {
        ...draft,
        kept: { ...draft.kept, guidance: { phases: action.phases } },
      };
    case "videos":
      return { ...draft, kept: { ...draft.kept, videos: action.videos } };
    case "guidance-reviewed":
      return { ...draft, guidanceBase: draft.slots };
    case "replace":
      return action.draft;
  }
}

export const filledCount = (draft: Draft) =>
  draft.slots.filter((slot) => slot !== null).length;

/**
 * Selections the current snapshot no longer lists as shared. They are kept,
 * never silently swapped or dropped: the author decides, and the draft cannot be
 * sent until they confirm they reviewed it against this version. Nothing is out
 * of place when the requester welcomes any character, uses it in their team, or
 * shares none to choose from, which leaves every character open.
 */
export function affectedSelections(draft: Draft, index: SnapshotIndex) {
  if (index.characters === "any" || (index.characters && !index.ids.length))
    return [];
  return draft.slots.flatMap((formId, position) =>
    formId && !index.forms.has(formId) && !index.teamOnly.includes(formId)
      ? [{ position: position as Position, formId }]
      : [],
  );
}

export const needsReview = (draft: Draft, index: SnapshotIndex) =>
  draft.reviewedVersion !== index.version;

/**
 * A review point that is not known (authored guidance restored without a
 * trustworthy one). It equals no slot, not even an empty one, so every step
 * that names a slot asks for review until the author acknowledges it. It is
 * never stored: it is not a catalog id.
 */
export const unknownBase = "?unknown";

/** One step whose acting slot holds a different character (or none) than when the guidance was last reviewed. */
export type AffectedStep = {
  phase: number;
  step: number;
  /** 0-based global step number, as the editor numbers steps (1 + this). */
  number: number;
  slots: Position[];
};

/**
 * Gate A: the steps that refer to a formation slot whose character changed
 * since the guidance was reviewed. Only referenced slots count, so a change
 * elsewhere in the formation never asks for a review. Moving a character
 * changes two slots, and a step on either is marked.
 */
export function guidanceAffected(draft: Draft): AffectedStep[] {
  const out: AffectedStep[] = [];
  let number = 0;
  (draft.kept.guidance?.phases ?? []).forEach((phase, p) =>
    phase.steps.forEach((step, s) => {
      const slots = (step.actors ?? []).filter(
        (slot) =>
          (draft.slots[slot] ?? null) !== (draft.guidanceBase[slot] ?? null),
      ) as Position[];
      if (slots.length) out.push({ phase: p, step: s, number, slots });
      number++;
    }),
  );
  return out;
}

export type EnvelopeProblem =
  | "no-character"
  | "no-alias"
  | "invalid"
  | "invalid-guidance"
  | "invalid-videos";

/**
 * Guidance as it is sent: empty steps dropped (the one automatic removal, as
 * the step card says), then phases left with neither a title nor a step. No
 * phase left means no guidance: a quick contribution.
 */
function sendableGuidance(phases: readonly Phase[] | undefined) {
  if (!phases?.length) return undefined;
  const normalized = normalizeProposalDraft({ guidance: { phases } }) as {
    guidance: { phases: Phase[] };
  };
  const kept = normalized.guidance.phases.filter(
    (phase) => phase.title?.trim() || phase.steps.length,
  );
  return kept.length ? { phases: kept } : undefined;
}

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
  const name = draft.name.trim() || teamNameFor(alias);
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
        const build = formId ? draft.gear[formId] : undefined;
        return {
          ...(intent ? { intent } : {}),
          assignment: formId
            ? {
                formId,
                ...(note && note.formId === formId
                  ? { notes: note.notes }
                  : {}),
                ...(isEmptyBuild(build) ? {} : { build }),
              }
            : null,
        };
      }),
      sidekicks: draft.sidekicks,
    },
  };
  const guidance = sendableGuidance(kept.guidance?.phases);
  const videos = kept.videos?.length ? kept.videos : undefined;
  const parsed = proposalEnvelopeSchema.safeParse({
    ...candidate,
    ...(guidance ? { guidance } : {}),
    ...(videos ? { videos } : {}),
  });
  if (parsed.success) return { ok: true, envelope: parsed.data, alias };
  // Point at the editor that holds the problem, so it is shown beside it.
  const at = new Set(parsed.error.issues.map((issue) => issue.path[0]));
  if (at.has("guidance")) return { ok: false, problem: "invalid-guidance" };
  if (at.has("videos")) return { ok: false, problem: "invalid-videos" };
  return { ok: false, problem: "invalid" };
}
