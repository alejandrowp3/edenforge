import { z } from "zod";
import { stableId } from "../../catalog/schema.ts";
import {
  positions,
  sidekickReferenceSchema,
} from "../../team-builder/model.ts";
import { limits } from "../limits.ts";
import {
  emptyDraft,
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
 * the quick path (guidance, videos, notes) is read back from the server, never
 * kept here.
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
export type StoredDraft = z.infer<typeof storedSchema>;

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
    const parsed = storedSchema.safeParse(JSON.parse(raw));
    // Anything unreadable, foreign or stale is removed rather than trusted.
    if (!parsed.success || now - parsed.data.savedAt > draftLifetimeMs) {
      store.removeItem(key);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

/** Persists the editable fields only. Returns false when the browser would not keep it. */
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
  try {
    store.setItem(draftKey(account, scope), JSON.stringify(value.data));
    return true;
  } catch {
    return false;
  }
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
    alias: stored.alias,
    reviewedVersion: stored.reviewedVersion,
  };
}
