import { z } from "zod";
import { stableId } from "../../catalog/schema.ts";
import {
  positions,
  sidekickReferenceSchema,
} from "../../team-builder/model.ts";
import { buildSchema, isEmptyBuild } from "../../team-builder/build.ts";
import { limits } from "../limits.ts";
import { videosSchema } from "../video.ts";
import {
  emptyDraft,
  unknownBase,
  explanationLimit,
  teamNameLimit,
  type Draft,
} from "./draft.ts";

/**
 * Drafts kept on this device (P7). One entry per account and per request (a
 * new proposal) or per proposal (an edit). An entry holds catalog ids, the
 * author's own text, the snapshot *version* it was reviewed against and the
 * identity it will be sent under — and nothing else. Never stored: the link
 * capability, the requester's snapshot or any other request material, the
 * requester's identity, a session or a credential. What an edit carries beyond
 * the quick path (notes, intents, purpose) is read back from the server.
 *
 * P8-B adds three optional fields, so a P7 entry still reads as before:
 * the author's guidance (in its draft form: a step may still be empty) and
 * videos, and the formation the guidance was last reviewed against. They hold
 * authored content and catalog ids only: never the editor's validity, a typed
 * link that was not added, start text that did not parse, the formation's
 * actor list, portraits or snapshot data. Each is validated on its own; an
 * invalid one is dropped without dropping the rest of the draft.
 *
 * The gear of the characters is optional in the same way. "Start from it" puts
 * the requester's own characters and gear in the draft, names written by hand
 * included and notes left out: from then on they are the author's to change.
 */
const prefix = "edenforge-contribution-draft:v1:";
/** A draft nobody came back to is dropped rather than kept forever on a shared device. */
export const draftLifetimeMs = 30 * 86_400_000;

export type DraftScope =
  | { kind: "request"; requestId: string }
  | { kind: "proposal"; proposalId: string };

export const draftKey = (account: string, scope: DraftScope) =>
  `${prefix}${encodeURIComponent(account)}:${scope.kind === "request" ? `r:${scope.requestId}` : `p:${scope.proposalId}`}`;

const text = (max: number) => z.string().max(max);
const storedSchema = z.strictObject({
  savedAt: z.number().int().nonnegative(),
  /** The proposal identity a new draft will be submitted under (UUIDv7), or the proposal being edited. */
  proposalId: z.uuidv7(),
  /** For an edit: the revision the local changes were made on. */
  baseRevision: z.number().int().min(1).optional(),
  reviewedVersion: z.number().int().min(1),
  slots: z.array(stableId.nullable()).length(positions.length),
  sidekicks: z.strictObject({
    main: sidekickReferenceSchema.nullable(),
    sub: sidekickReferenceSchema.nullable(),
  }),
  name: text(teamNameLimit),
  explanation: text(explanationLimit),
  alias: text(limits.alias),
});
/** A step as the editor holds it: the same fields and limits as P1, but it may still be empty. */
const draftStepSchema = z.strictObject({
  text: z.string().max(limits.stepText).optional(),
  turn: z.number().int().min(1).max(limits.turn).optional(),
  actors: z
    .array(z.number().int().min(0).max(5))
    .max(limits.actors)
    .refine((a) => new Set(a).size === a.length)
    .optional(),
  anotherForce: z.boolean().optional(),
});
export const storedGuidanceSchema = z
  .strictObject({
    phases: z
      .array(
        z.strictObject({
          title: z.string().max(limits.phaseTitle).optional(),
          steps: z.array(draftStepSchema).max(limits.stepsPerPhase),
        }),
      )
      .max(limits.phases),
  })
  .refine(
    (g) =>
      g.phases.reduce((n, p) => n + p.steps.length, 0) <= limits.stepsTotal,
  );
const storedBaseSchema = z.array(stableId.nullable()).length(positions.length);
/** What the characters of the team carry: catalog ids and names written by hand. */
const storedGearSchema = z
  .record(stableId, buildSchema)
  .refine((gear) => Object.keys(gear).length <= positions.length);
const optional = {
  gear: storedGearSchema,
  guidance: storedGuidanceSchema,
  videos: videosSchema,
  guidanceBase: storedBaseSchema,
} as const;

export type StoredDraft = z.infer<typeof storedSchema> & {
  gear?: z.infer<typeof storedGearSchema>;
  guidance?: z.infer<typeof storedGuidanceSchema>;
  videos?: z.infer<typeof videosSchema>;
  guidanceBase?: z.infer<typeof storedBaseSchema>;
};

/** Each optional field on its own: an invalid one is left out, the rest of the draft is kept. */
function optionalFields(raw: unknown) {
  const out: Partial<Pick<StoredDraft, keyof typeof optional>> = {};
  if (!raw || typeof raw !== "object") return out;
  const record = raw as Record<string, unknown>;
  for (const field of Object.keys(optional) as (keyof typeof optional)[]) {
    if (!(field in record)) continue;
    const parsed = optional[field].safeParse(record[field]);
    if (parsed.success) Object.assign(out, { [field]: parsed.data });
  }
  return out;
}
const withoutOptional = (raw: unknown) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const rest = { ...(raw as Record<string, unknown>) };
  for (const field of Object.keys(optional)) delete rest[field];
  return rest;
};

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem"> & {
  readonly length: number;
  key(index: number): string | null;
};

/** `localStorage` can itself throw (blocked storage); a blocked browser simply keeps nothing. */
export function draftStore(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Whether this browser keeps what is written now: a blocked, full or
 * private-mode store can be present and still refuse a write. The answer decides
 * whether the proposal identity survives a reload, so it is asked, not assumed.
 */
export function storageWorks(store: Store | null): boolean {
  if (!store) return false;
  const probe = `${prefix}probe`;
  try {
    store.setItem(probe, "1");
    const kept = store.getItem(probe) === "1";
    store.removeItem(probe);
    return kept;
  } catch {
    return false;
  }
}

export function readDraft(
  store: Store | null,
  account: string,
  scope: DraftScope,
  now = Date.now(),
): StoredDraft | null {
  if (!store) return null;
  const key = draftKey(account, scope);
  try {
    const raw = store.getItem(key);
    if (raw === null) return null;
    const json: unknown = JSON.parse(raw);
    const parsed = storedSchema.safeParse(withoutOptional(json));
    // Anything unreadable, foreign or stale is removed rather than trusted.
    if (!parsed.success || now - parsed.data.savedAt > draftLifetimeMs) {
      store.removeItem(key);
      return null;
    }
    return { ...parsed.data, ...optionalFields(json) };
  } catch {
    return null;
  }
}

/** Persists the editable fields only. Returns true only when the browser kept all of it: false when the write was refused, or when authored guidance or videos had to be left out. */
export function writeDraft(
  store: Store | null,
  account: string,
  scope: DraftScope,
  draft: Draft,
  identity: { proposalId: string; baseRevision?: number },
  now = Date.now(),
): boolean {
  if (!store) return false;
  const value = storedSchema.safeParse({
    savedAt: now,
    proposalId: identity.proposalId,
    ...(identity.baseRevision ? { baseRevision: identity.baseRevision } : {}),
    reviewedVersion: draft.reviewedVersion,
    slots: draft.slots,
    sidekicks: draft.sidekicks,
    name: draft.name,
    explanation: draft.explanation,
    alias: draft.alias,
  });
  if (!value.success) return false;
  const gear = Object.fromEntries(
    draft.slots.flatMap((formId) =>
      formId && !isEmptyBuild(draft.gear[formId])
        ? [[formId, draft.gear[formId]]]
        : [],
    ),
  );
  const equipped = Object.keys(gear).length > 0;
  const extra = optionalFields({
    // In an edit, no gear says that what the server holds was taken off.
    ...(equipped || identity.baseRevision ? { gear } : {}),
    // The review point means something only next to guidance; a quick draft
    // is stored exactly as P7 stored it.
    ...(draft.kept.guidance
      ? { guidance: draft.kept.guidance, guidanceBase: draft.guidanceBase }
      : {}),
    ...(draft.kept.videos ? { videos: draft.kept.videos } : {}),
  });
  try {
    store.setItem(
      draftKey(account, scope),
      JSON.stringify({ ...value.data, ...extra }),
    );
  } catch {
    return false;
  }
  // The rest of the draft is written either way, so it stays recoverable, but
  // authored content left out by its schema is not reported as kept (F40-4).
  // The review point is not authored: an unknown one is left out on purpose and
  // restores as a conservative review.
  return (
    (!equipped || "gear" in extra) &&
    (!draft.kept.guidance || "guidance" in extra) &&
    (!draft.kept.videos || "videos" in extra)
  );
}

export function removeDraft(
  store: Store | null,
  account: string,
  scope: DraftScope,
) {
  try {
    store?.removeItem(draftKey(account, scope));
  } catch {
    /* Nothing to clear. */
  }
}

/** Every draft of one account, for an explicit sign-out on a possibly shared device. */
export function clearAccountDrafts(store: Store | null, account: string) {
  if (!store) return;
  const own = `${prefix}${encodeURIComponent(account)}:`;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key?.startsWith(own)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    /* Nothing to clear. */
  }
}

/** A stored draft back into the editor, on top of whatever the server holds for the parts it does not keep. */
export function restoreDraft(stored: StoredDraft, base?: Draft): Draft {
  const draft = base ?? emptyDraft(stored.reviewedVersion);
  const first = stored.slots.findIndex((slot) => slot === null);
  return {
    ...draft,
    slots: stored.slots,
    selected: (first < 0 ? 0 : first) as Draft["selected"],
    sidekicks: stored.sidekicks,
    name: stored.name,
    explanation: stored.explanation,
    gear: stored.gear ?? draft.gear,
    alias: stored.alias,
    reviewedVersion: stored.reviewedVersion,
    // The author's own guidance and videos win over what the server holds; a
    // P7 entry has neither, so the loaded proposal's stay.
    kept: {
      ...draft.kept,
      ...(stored.guidance
        ? {
            guidance: stored.guidance as NonNullable<Draft["kept"]["guidance"]>,
          }
        : {}),
      ...(stored.videos ? { videos: stored.videos } : {}),
    },
    // The review point belongs to the guidance it was stored with (F40-1):
    // - local guidance kept: its own review point or, if that is missing or
    //   invalid, an unknown one, so every referenced step asks again;
    // - local guidance absent or discarded: the fallback guidance keeps the
    //   base it came with (an edit's saved formation; nobody for a new one),
    //   never a review point recorded for other guidance.
    guidanceBase: stored.guidance
      ? (stored.guidanceBase ?? positions.map(() => unknownBase))
      : draft.guidanceBase,
  };
}
