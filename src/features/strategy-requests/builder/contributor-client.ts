"use client";

import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";
import { z } from "zod";
import { useAccountSession } from "../../account/account";
import { accountHeader } from "../../collection/cloud-model";
import {
  canRetryCommand,
  readCommandFailure,
  retryDeadline,
} from "../commands";
import {
  contributionSnapshotSchema,
  contributionsSchema,
  contributorCommandResponseSchema,
  type ContributorCommand,
} from "../contributor-api";
import { contributorWorkKey } from "../keys";
import {
  ContributorError,
  contributorCommands,
  heldOf,
  type Work,
} from "./contributor-commands";

const endpoint = "/api/strategy-requests/contributions";
const timeoutMs = 20_000;

export type CommandResult = z.infer<typeof contributorCommandResponseSchema>;
export type ContributionRead = z.infer<typeof contributionSnapshotSchema>;
export type ContributionsPage = z.infer<typeof contributionsSchema>;

const failureBody = z.object({
  error: z.string(),
  currentVersion: z.number().int().positive().optional(),
  currentRevision: z.number().int().positive().optional(),
});

export async function readFailure(response: Response) {
  const payload: unknown = await response.json().catch(() => null);
  const parsed = failureBody.safeParse(payload);
  const failure = readCommandFailure(payload, response.status);
  return new ContributorError(
    failure.code,
    response.status,
    {
      ...(parsed.data?.currentVersion
        ? { currentVersion: parsed.data.currentVersion }
        : {}),
      ...(parsed.data?.currentRevision
        ? { currentRevision: parsed.data.currentRevision }
        : {}),
    },
    failure.transport,
  );
}

export const signalFor = (signal?: AbortSignal) =>
  signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);

/** One page of the author's own proposals. */
export async function fetchContributions(
  account: string,
  before: string | undefined,
  signal?: AbortSignal,
) {
  const query = before ? `?before=${encodeURIComponent(before)}` : "";
  const response = await fetch(`${endpoint}${query}`, {
    cache: "no-store",
    headers: { [accountHeader]: account },
    signal: signalFor(signal),
  });
  if (!response.ok) throw await readFailure(response);
  return contributionsSchema.parse(await response.json());
}

/** One of the author's own proposals, with the snapshot it can be rebased onto (no link token involved). */
export async function fetchContribution(
  account: string,
  proposalId: string,
  signal?: AbortSignal,
) {
  const response = await fetch(
    `${endpoint}/${encodeURIComponent(proposalId)}`,
    {
      cache: "no-store",
      headers: { [accountHeader]: account },
      signal: signalFor(signal),
    },
  );
  if (!response.ok) throw await readFailure(response);
  return contributionSnapshotSchema.parse(await response.json());
}

async function postCommand(
  account: string,
  command: ContributorCommand,
  signal: AbortSignal,
) {
  const response = await fetch(endpoint, {
    method: "POST",
    cache: "no-store",
    // The capability (for a submit) is only ever in this body.
    referrerPolicy: "no-referrer",
    headers: { [accountHeader]: account, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "command", command }),
    signal: signalFor(signal),
  });
  if (!response.ok) throw await readFailure(response);
  return contributorCommandResponseSchema.parse(await response.json());
}

export { contributionKey, contributionsKey, contributorWorkKey } from "../keys";
export {
  ContributorError,
  intentFor,
  isDefinitiveRefusal,
  uncertainMessage,
  type Held,
  type Outcome as ContributorOutcome,
} from "./contributor-commands";

/**
 * The contributor command lifecycle for one account (see contributor-commands).
 * The slot lives in the query cache under the account's private key, so the
 * account cleanup aborts and drops it with everything else that account read.
 */
export function useContributorCommands(account: string) {
  const client = useQueryClient();
  const { expire, session } = useAccountSession();
  const workKey = contributorWorkKey(account);
  const signedIn = session.state === "signed-in" ? session.account.id : null;

  // Two lifetimes, kept apart (F38-8):
  // - the screen: work is started or driven only by a mounted screen whose
  //   account is signed in (`inScope`, cleared on unmount);
  // - the session: a command already posted is followed to its answer while
  //   its account stays signed in, whichever screen is showing (`inSession`).
  //   Old work never reaches a new session: the account cleanup drops the slot
  //   it would have to own, and a 401 needs that ownership too.
  const scope = useRef<string | null>(null);
  const signedInAs = useRef<string | null>(null);
  useLayoutEffect(() => {
    signedInAs.current = signedIn;
    scope.current = signedIn === account ? account : null;
    return () => {
      scope.current = null;
    };
  }, [account, signedIn]);
  const inScope = useCallback((owner: string) => scope.current === owner, []);
  const inSession = useCallback(
    (owner: string) => signedInAs.current === owner,
    [],
  );

  // null is "nothing is held": a written value, so every reader re-renders.
  const { data: work } = useQuery<Work | null>({
    queryKey: workKey,
    queryFn: skipToken,
    gcTime: Infinity,
    structuralSharing: false,
  });

  const machine = useMemo(
    () =>
      contributorCommands({
        account,
        inScope,
        inSession,
        expire,
        store: {
          get: (key) => client.getQueryData<Work | null>(key),
          set: (key, value) => client.setQueryData<Work | null>(key, value),
          invalidate: (key) => client.invalidateQueries({ queryKey: key }),
        },
        port: { post: postCommand, read: fetchContribution },
      }),
    [account, client, expire, inScope, inSession],
  );

  const held = heldOf(work);
  // Re-render when the held attempt leaves the window the server replays in.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const commandId = held?.commandId;
  useEffect(() => {
    if (!commandId) return;
    const delay = Math.max(0, retryDeadline(commandId) - Date.now());
    const timer = window.setTimeout(tick, Math.min(delay, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [commandId]);

  return {
    ...machine,
    /** What is held for this account, whichever workflow it belongs to. Never the payload. */
    held,
    busy: !!held && (held.phase !== "uncertain" || held.settling),
    /** Only the workflow that owns the unknown outcome may replay it. */
    canRetry: (intent: string) =>
      held?.intent === intent &&
      held.phase === "uncertain" &&
      !held.settling &&
      !!held.commandId &&
      canRetryCommand(held.commandId),
  };
}
