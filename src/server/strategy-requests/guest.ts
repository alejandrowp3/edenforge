import "server-only";
import { createHash } from "node:crypto";
import type { ContributorCommand } from "../../features/strategy-requests/contributor-api.ts";
import {
  beyondGuest,
  guestAlias,
} from "../../features/strategy-requests/guest-api.ts";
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
  if (beyondGuest(operation.content)) return fail("invalid-input", 400);
  return runContributorCommand(tx, guest, {
    ...command,
    operation: {
      ...operation,
      alias: guestAlias(guest.slice("guest_".length)),
    },
  });
}
