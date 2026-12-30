import "server-only";
import { createHash } from "node:crypto";
import type { ContributorCommand } from "../../features/strategy-requests/contributor-api.ts";
import {
  beyondGuest,
  fitsGuest,
  guestAlias,
} from "../../features/strategy-requests/guest-api.ts";
import { plainBuild } from "../../features/strategy-requests/gear.ts";
import { proposalEnvelopeSchema } from "../../features/strategy-requests/schema.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../db/collection.ts";
import { runContributorCommand } from "./contributor.ts";
import { fail, requireSameOrigin } from "./service.ts";

const digestOf = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

/**
 * The identity a guest contributes under. Only the digest of their secret is
 * ever stored, and its shape is the one `strategy_is_guest` recognises, so no
 * account can be mistaken for a guest or the other way round.
 */
export const guestIdentity = (secret: string) => `guest_${digestOf(secret)}`;

/** The session wrapper of a guest: the same transaction an account gets, for the identity their secret proves. */
export async function withGuest<T>(
  request: Request,
  secret: string,
  work: (tx: CollectionTransaction, guest: string) => Promise<T>,
) {
  await requireSameOrigin(request);
  return withCollectionSession(
    async () => ({ user: { id: guestIdentity(secret) } }),
    work,
  );
}

/**
 * What a guest's team is stored as: their characters, what they carry and the explanation, under the server's own name.
 * The full contract also has a purpose, intents, Sidekicks and notes on a character or its gear, which the page never
 * sends and the requester would not be shown before saving the team as their own, so nothing of that is kept.
 */
export function guestContent(content: unknown, alias: string) {
  const parsed = proposalEnvelopeSchema.safeParse(content);
  if (!parsed.success || beyondGuest(content)) return null;
  const { slots, strategyNotes } = parsed.data.team;
  if (!slots.some((slot) => slot.assignment)) return null;
  return proposalEnvelopeSchema.parse({
    version: 1,
    team: {
      version: 1,
      name: `Team by ${alias}`,
      ...(strategyNotes ? { strategyNotes } : {}),
      slots: slots.map(({ assignment }) => {
        const build = plainBuild(assignment?.build);
        return {
          assignment: assignment
            ? { formId: assignment.formId, ...(build ? { build } : {}) }
            : null,
        };
      }),
      sidekicks: { main: null, sub: null },
    },
  });
}

/**
 * One command of a guest. Everything but the name and what a guest may say is
 * the contributor command itself; the places, the daily allowance and whether
 * this request takes guests at all are decided by `strategy_guest_guard`.
 */
export async function runGuestCommand(
  tx: CollectionTransaction,
  guest: string,
  command: ContributorCommand,
) {
  const { operation } = command;
  if (operation.kind === "withdraw")
    return runContributorCommand(tx, guest, command);
  const alias = guestAlias(guest.slice("guest_".length));
  const content = guestContent(operation.content, alias);
  if (!content) return fail("invalid-input", 400);
  if (!fitsGuest(content)) return fail("payload-too-large", 413);
  return runContributorCommand(tx, guest, {
    ...command,
    operation: { ...operation, alias, content },
  });
}
