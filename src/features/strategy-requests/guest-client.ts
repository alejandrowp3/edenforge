import { proposalEnvelopeSchema, type ProposalEnvelope } from "./schema.ts";
import type { StrategyContributions } from "./contributor-api.ts";
import { beyondGuest, guestSecretPattern, hasLink } from "./guest-api.ts";
import { buildEnvelope, emptyDraft, type Draft } from "./builder/draft.ts";
import { contributorMessage } from "./builder/messages.ts";
import { sameCommandInput } from "./commands.ts";
import { gearOf, teamGear, type Gear } from "./gear.ts";

/**
 * What this browser needs to send, change and take back a team without an account. The secret proves whose team it is:
 * whoever holds it can change that one team, so it stays on this device, and each request gets its own.
 */
const secretKey = (requestId: string) => `edenforge-guest-team:v1:${requestId}`;

export function readGuestSecret(
  store: Pick<Storage, "getItem"> | null,
  requestId: string,
): string | null {
  try {
    const kept = store?.getItem(secretKey(requestId)) ?? null;
    return kept && guestSecretPattern.test(kept) ? kept : null;
  } catch {
    return null;
  }
}

/** False when this browser keeps nothing: the team can still be sent, but not changed after the page is closed. */
export function keepGuestSecret(
  store: Pick<Storage, "getItem" | "setItem"> | null,
  requestId: string,
  secret: string,
): boolean {
  try {
    store?.setItem(secretKey(requestId), secret);
  } catch {
    return false;
  }
  return readGuestSecret(store, requestId) === secret;
}

export const newGuestSecret = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))
    .replaceAll("+", "-")
    .replaceAll("/", "_");

/** The digest the server derives the guest's name from, so the name can be shown before anything is sent. */
export async function guestDigest(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The team a guest has on a request, as the server holds it. */
export type GuestTeam = {
  proposalId: string;
  revision: number;
  slots: readonly (string | null)[];
  note: string;
  gear: Gear;
  /** False while the requester has it hidden. */
  shown: boolean;
};

export function guestTeamOf(
  answer: StrategyContributions,
  requestId: string,
): GuestTeam | null {
  const mine = answer.contributions.find(
    (row) => row.requestId === requestId && row.state === "active",
  );
  if (!mine) return null;
  const content = proposalEnvelopeSchema.safeParse(mine.content);
  if (!content.success) return null;
  const { team } = content.data;
  return {
    proposalId: mine.proposalId,
    revision: mine.revision,
    slots: team.slots.map((slot) => slot.assignment?.formId ?? null),
    note: team.strategyNotes ?? "",
    gear: teamGear(team),
    shown: mine.status !== "not-shown",
  };
}

/** What a guest sends: characters, what they carry and one explanation. */
export type GuestDraft = Pick<Draft, "slots" | "explanation" | "gear">;
export function guestEnvelope(
  draft: GuestDraft,
  alias: string,
): ProposalEnvelope | null {
  const built = buildEnvelope({
    ...emptyDraft(1),
    slots: draft.slots,
    explanation: draft.explanation,
    gear: gearOf(draft.slots, draft.gear),
    alias,
  });
  return built.ok ? built.envelope : null;
}

/** Whether what the server holds is what was just sent, for an answer that never arrived. */
export const carriesTeam = (team: GuestTeam, sent: GuestDraft) =>
  sameCommandInput(
    [team.slots, team.note, team.gear],
    [sent.slots, sent.explanation.trim(), gearOf(sent.slots, sent.gear)],
  );

/** The characters just picked, in whatever the account had already begun: its text, guidance and videos stay. */
export const takeOver = (picked: Draft, theirs: Draft | null): Draft =>
  theirs
    ? {
        ...theirs,
        slots: picked.slots,
        selected: picked.selected,
        gear: { ...theirs.gear, ...picked.gear },
        explanation: theirs.explanation || picked.explanation,
      }
    : picked;

export const guestNoteProblem = (note: string) =>
  hasLink(note)
    ? "Guests can’t send links. Take it out, or sign in to add videos."
    : undefined;

/** Gear can be named by hand, so a link can be in there too. */
export const guestGearProblem = (name: string) =>
  hasLink(name)
    ? "Guests can’t send links. Write the name of the gear instead."
    : undefined;

/** Whose gear has a link in it: their own can bring one, from the player who asked. */
export const linkedGear = (slots: Draft["slots"], gear: Gear) =>
  Object.entries(gearOf(slots, gear)).flatMap(([formId, build]) =>
    beyondGuest(build) ? [formId] : [],
  );

/** The shared wording speaks to someone with an account and a list of contributions; a guest has neither. */
const messages: Record<string, string> = {
  "snapshot-stale":
    "They changed the characters they share. Check your team, then send it again.",
  "request-closed": "This request closed, so it can’t take teams any more.",
  "request-unavailable": "This request isn’t available any more.",
  "not-accepting": "This request isn’t accepting teams from you right now.",
  "limit-reached":
    "You already sent them a team from this browser. Reload the page to change it.",
  "quota-exceeded":
    "You’ve made many changes today. Your team is kept here; try again tomorrow.",
  "invalid-input": "Some of this can’t be sent. Check your explanation.",
  "payload-too-large":
    "This is too much to send. Shorten your explanation or take off some gear, then try again.",
};
export const guestMessage = (code: string) =>
  messages[code] ?? contributorMessage(code);

/** Refusals that signing in gets past. */
export const signInHelps = (code: string | undefined) =>
  code === "guests-not-accepted" ||
  code === "guests-full" ||
  code === "guests-paused" ||
  code === "guest-check-failed";
