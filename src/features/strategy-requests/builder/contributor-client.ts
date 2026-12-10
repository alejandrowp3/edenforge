"use client";

import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { useAccountSession } from "../../account/account";
import { accountHeader } from "../../collection/cloud-model";
import { newStrategyCommandId } from "../api";
import {
  canRetryCommand,
  classifyOutcome,
  retryDeadline,
  sameCommandInput,
} from "../commands";
import {
  contributionSnapshotSchema,
  contributionsSchema,
  contributorCommandResponseSchema,
  type ContributorCommand,
} from "../contributor-api";
import { strategyPrivateKey } from "../keys";
import { contributorMessage } from "./messages";

const endpoint = "/api/strategy-requests/contributions";
const timeoutMs = 20_000;

type Operation = ContributorCommand["operation"];
export type CommandResult = z.infer<typeof contributorCommandResponseSchema>;
export type ContributionRead = z.infer<typeof contributionSnapshotSchema>;
export type ContributionsPage = z.infer<typeof contributionsSchema>;

/** A refusal the server named, with the conflict detail it carries. Transport failures never become one. */
export class ContributorError extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail: { currentVersion?: number; currentRevision?: number };
  constructor(
    code: string,
    status: number,
    detail: ContributorError["detail"] = {},
  ) {
    super(code);
    this.name = "ContributorError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

const failureBody = z.object({
  error: z.string(),
  currentVersion: z.number().int().positive().optional(),
  currentRevision: z.number().int().positive().optional(),
});

async function readFailure(response: Response) {
  const parsed = failureBody.safeParse(await response.json().catch(() => null));
  return new ContributorError(
    parsed.data?.error ?? "unexpected",
    response.status,
    {
      ...(parsed.data?.currentVersion
        ? { currentVersion: parsed.data.currentVersion }
        : {}),
      ...(parsed.data?.currentRevision
        ? { currentRevision: parsed.data.currentRevision }
        : {}),
    },
  );
}

const signalFor = (signal?: AbortSignal) =>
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

/** Contributor command state lives with the account's other private entries, so it is cleared with them. */
export const contributorWorkKey = (account: string) =>
  [...strategyPrivateKey(account), "contribution-work"] as const;
export const contributionsKey = (account: string) =>
  [...strategyPrivateKey(account), "contributions"] as const;
export const contributionKey = (account: string, proposalId: string) =>
  [...strategyPrivateKey(account), "contribution", proposalId] as const;

export type ContributorOutcome =
  | { status: "ok"; result: CommandResult }
  | {
      status: "rejected";
      code: string;
      message: string;
      detail: ContributorError["detail"];
    }
  /** It may or may not have run. The identity is kept so a retry replays it. */
  | { status: "uncertain"; message: string }
  /** A command is already in flight or being settled. Nothing was sent. */
  | { status: "busy"; message: string }
  /** An earlier command's outcome is unknown; nothing new starts until it is settled. */
  | { status: "blocked"; message: string };

type Pending = { intent: string; account: string; command: ContributorCommand };
type Work = {
  phase: "sending" | "uncertain" | "settled";
  controller?: AbortController;
  pending?: Pending;
  settling?: boolean;
};

export const uncertainMessage =
  "We couldn’t confirm whether that went through. Try the same attempt again, or check what was saved.";
const busyMessage = "That is already being sent.";
const blockedMessage =
  "An earlier attempt hasn’t been accounted for yet. Try it again or check what was saved first.";
const expiredMessage =
  "That attempt is too old to repeat. Check what was saved before trying again.";

/**
 * Whether a held command's own change is on the server, read from the proposal
 * it names rather than inferred from the call having returned.
 */
async function commandLanded(held: Pending, signal: AbortSignal) {
  const operation = held.command.operation;
  try {
    const read = await fetchContribution(
      held.account,
      operation.proposalId,
      signal,
    );
    if (operation.kind === "submit") return true;
    if (operation.kind === "withdraw") return read.state === "withdrawn";
    return read.revision > operation.expectedRevision;
  } catch (error) {
    // Only an authoritative "not yours / not there" proves a submit did not land.
    if (
      error instanceof ContributorError &&
      error.status === 404 &&
      operation.kind === "submit"
    )
      return false;
    throw error;
  }
}

/**
 * Submit, revise and withdraw for one account, with the P5 lifecycle: the
 * identity belongs to one workflow (`intent`) and to the exact input the author
 * confirmed. The same input replays under the same identity; anything else waits
 * until an unknown outcome is settled, and then goes out as a new command. Never
 * resubmitted on its own, never under a new identity behind the author's back.
 */
export function useContributorCommands(account: string) {
  const client = useQueryClient();
  const { expire } = useAccountSession();
  const workKey = contributorWorkKey(account);
  const [expired, setExpired] = useState<string>();

  const scope = useRef(account);
  useLayoutEffect(() => {
    scope.current = account;
  }, [account]);
  const inScope = useCallback((owner: string) => scope.current === owner, []);

  const { data: held } = useQuery<Work | null>({
    queryKey: workKey,
    queryFn: skipToken,
    gcTime: Infinity,
    structuralSharing: false,
  });
  const work = held ?? undefined;

  const send = useCallback(
    async (pending: Pending): Promise<ContributorOutcome> => {
      const owner = pending.account;
      const key = contributorWorkKey(owner);
      if (!inScope(owner))
        return { status: "uncertain", message: uncertainMessage };
      const controller = new AbortController();
      const put = (next: Work | null) => client.setQueryData(key, next);
      const current = () =>
        inScope(owner) &&
        client.getQueryData<Work>(key)?.controller === controller;
      put({ phase: "sending", controller, pending });
      try {
        const result = await postCommand(
          owner,
          pending.command,
          controller.signal,
        );
        if (result.commandId !== pending.command.commandId)
          throw new Error("unmatched-receipt");
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        put({ phase: "settled" });
        await client.invalidateQueries({ queryKey: contributionsKey(owner) });
        await client.invalidateQueries({
          queryKey: contributionKey(owner, result.proposalId),
        });
        return { status: "ok", result };
      } catch (error) {
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        const outcome = classifyOutcome(
          error instanceof ContributorError
            ? { status: error.status, code: error.code }
            : null,
        );
        if (outcome.kind === "rejected") {
          if (error instanceof ContributorError && error.status === 401)
            expire();
          // A definite answer: the identity is spent and is not offered for retry.
          put({ phase: "settled" });
          return {
            status: "rejected",
            code: outcome.code,
            message: contributorMessage(outcome.code),
            detail: error instanceof ContributorError ? error.detail : {},
          };
        }
        put({ phase: "uncertain", pending });
        return { status: "uncertain", message: uncertainMessage };
      }
    },
    [client, expire, inScope],
  );

  const run = useCallback(
    async (
      intent: string,
      generation: string,
      operation: Operation,
    ): Promise<ContributorOutcome> => {
      const latest = client.getQueryData<Work>(workKey);
      if (latest?.phase === "sending" || latest?.settling)
        return { status: "busy", message: busyMessage };
      const pending =
        latest?.phase === "uncertain" ? latest.pending : undefined;
      if (pending) {
        const identical =
          pending.intent === intent &&
          pending.account === account &&
          pending.command.generation === generation &&
          sameCommandInput(pending.command.operation, operation);
        if (!identical) return { status: "blocked", message: blockedMessage };
        if (!canRetryCommand(pending.command.commandId)) {
          setExpired(pending.command.commandId);
          return {
            status: "rejected",
            code: "command-outside-window",
            message: expiredMessage,
            detail: {},
          };
        }
        return send(pending);
      }
      return send({
        intent,
        account,
        command: { generation, commandId: newStrategyCommandId(), operation },
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [account, client, send],
  );

  const pending = work?.phase === "uncertain" ? work.pending : undefined;
  const pendingId = pending?.command.commandId;
  useEffect(() => {
    if (!pendingId) return;
    const delay = Math.max(0, retryDeadline(pendingId) - Date.now());
    const timer = window.setTimeout(() => setExpired(pendingId), delay);
    return () => window.clearTimeout(timer);
  }, [pendingId]);

  /** The same bytes again, under the same identity: the database replays its first answer. */
  const retry = useCallback((): Promise<ContributorOutcome> => {
    const latest = client.getQueryData<Work>(workKey);
    if (latest?.phase === "sending" || latest?.settling)
      return Promise.resolve({ status: "busy", message: busyMessage });
    if (latest?.phase !== "uncertain" || !latest.pending)
      return Promise.resolve({
        status: "uncertain",
        message: uncertainMessage,
      });
    if (!canRetryCommand(latest.pending.command.commandId)) {
      setExpired(latest.pending.command.commandId);
      return Promise.resolve({
        status: "rejected",
        code: "command-outside-window",
        message: expiredMessage,
        detail: {},
      });
    }
    return send(latest.pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account, send]);

  /**
   * The explicit way out of an unknown outcome: read the proposal first, then
   * release the identity. Only a read that succeeded releases it.
   */
  const reconcile = useCallback(async (): Promise<
    | { status: "reconciled"; committed: boolean; proposalId: string }
    | { status: "failed" }
    | { status: "busy" }
  > => {
    const latest = client.getQueryData<Work>(workKey);
    if (latest?.phase !== "uncertain" || !latest.pending || latest.settling)
      return { status: "busy" };
    const controller = new AbortController();
    const owner = account;
    client.setQueryData<Work>(workKey, {
      ...latest,
      controller,
      settling: true,
    });
    const mine = () =>
      inScope(owner) &&
      client.getQueryData<Work>(workKey)?.controller === controller;
    try {
      const committed = await commandLanded(latest.pending, controller.signal);
      if (!mine()) return { status: "busy" };
      client.setQueryData<Work | null>(workKey, null);
      await client.invalidateQueries({ queryKey: contributionsKey(owner) });
      return {
        status: "reconciled",
        committed,
        proposalId: latest.pending.command.operation.proposalId,
      };
    } catch {
      if (mine()) client.setQueryData<Work>(workKey, latest);
      return { status: "failed" };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account, inScope]);

  return {
    run,
    retry,
    reconcile,
    busy: work?.phase === "sending" || !!work?.settling,
    sending: work?.phase === "sending",
    uncertain: !!pending,
    /** The workflow an unknown outcome belongs to, so only its own screen offers a retry. */
    uncertainIntent: pending?.intent,
    canRetry: !!pending && pendingId !== expired && !work?.settling,
  };
}
