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
import { useAccountSession } from "../account/account";
import { accountHeader } from "../collection/cloud-model";
import {
  commandResponseSchema,
  linkResponseSchema,
  newStrategyCommandId,
  overviewSchema,
  previewResponseSchema,
  requestDetailSchema,
  strategyErrorFallback,
  strategyErrorMessages,
  type StrategyCommand,
} from "./api";
import type { previewSchema } from "./api";
import {
  canRetryCommand,
  classifyOutcome,
  retryDeadline,
  sameCommandInput,
} from "./commands";
import {
  strategyDetailKey,
  strategyOverviewKey,
  strategyPrivateKey,
  strategyWorkKey,
  clearStrategyAccount,
} from "./keys";

type Preview = z.input<typeof previewSchema>;
type Overview = z.infer<typeof overviewSchema>;
type Detail = z.infer<typeof requestDetailSchema>;
type CommandResult = z.infer<typeof commandResponseSchema>;
type PreviewResult = z.infer<typeof previewResponseSchema>;
type LinkResult = z.infer<typeof linkResponseSchema>;
type Operation = StrategyCommand["operation"];

const endpoint = "/api/strategy-requests";
const timeoutMs = 20_000;

/** A refusal the server named. Transport failures are never turned into one. */
export class StrategyError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number) {
    super(code);
    this.name = "StrategyError";
    this.code = code;
    this.status = status;
  }
}
export const strategyMessage = (code: string) =>
  strategyErrorMessages[code] ?? strategyErrorFallback;

const isSessionFailure = (error: unknown) =>
  error instanceof StrategyError &&
  (error.status === 401 || error.status === 403);

/**
 * A refusal that settles the question: the request is gone, this account may
 * not see it, or the installation does not serve the feature. Whatever was read
 * before is no longer the truth, so it is dropped rather than left on screen
 * with its controls live. A transport failure proves none of that, and keeps
 * what was read, marked stale.
 */
const isDefinitiveRefusal = (error: unknown) =>
  error instanceof StrategyError &&
  (error.status === 401 ||
    error.status === 403 ||
    error.status === 404 ||
    error.status === 410 ||
    error.status === 503);

const errorBody = z.object({ error: z.string() });

async function readFailure(response: Response) {
  const payload: unknown = await response.json().catch(() => null);
  const parsed = errorBody.safeParse(payload);
  return new StrategyError(parsed.data?.error ?? "unexpected", response.status);
}

export type CommandOutcome =
  | { status: "ok"; result: CommandResult }
  | {
      status: "rejected";
      code: string;
      message: string;
      /** The owner must review again; a retry of this command cannot succeed. */
      review: boolean;
    }
  /** The server may or may not have run it. The identity is kept for a retry. */
  | { status: "uncertain"; message: string }
  /** A command is already in flight. Nothing was sent. */
  | { status: "busy"; message: string }
  /**
   * An earlier command's outcome is still unknown, so a different command — or
   * the same workflow with changed input — cannot start under a new identity
   * until the owner settles it. Nothing was sent.
   */
  | { status: "blocked"; message: string; intent: string };

/**
 * One submission: the identity the server sees, the workflow that started it
 * and the account that owns it. A retry sends this object again, unchanged.
 */
type Pending = {
  intent: string;
  account: string;
  command: StrategyCommand;
  description: string;
};
type Work = {
  phase: "sending" | "done" | "rejected" | "review" | "uncertain";
  message: string;
  intent?: string;
  controller?: AbortController;
  pending?: Pending;
};

const uncertainMessage =
  "The outcome of that change is unknown. Retry the same attempt, or reload to see the current state.";
const busyMessage = "That change is already being sent.";
const blockedMessage =
  "An earlier change has not been accounted for yet. Retry it, or reload the current state, before starting another.";
const expiredMessage =
  "This attempt is too old to repeat. Reload to see the current state.";

const clearAccount = clearStrategyAccount;

async function fetchOverview(account: string, signal: AbortSignal) {
  const response = await fetch(endpoint, {
    cache: "no-store",
    headers: { [accountHeader]: account },
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  });
  if (!response.ok) throw await readFailure(response);
  return overviewSchema.parse(await response.json());
}

async function request<T>(
  account: string,
  body: unknown,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST",
    cache: "no-store",
    headers: { [accountHeader]: account, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw await readFailure(response);
  return schema.parse(await response.json());
}

/**
 * The owner's workspace: the overview read, and every command that changes a
 * request. A command identity belongs to the workflow that started it and to
 * the exact input the owner confirmed. Resubmitting that same input sends the
 * same identity, so the database replays its original result; anything else
 * either waits for the first outcome or goes out as a new command.
 */
export function useStrategyRequests(account: string | null, enabled: boolean) {
  const client = useQueryClient();
  const { expire } = useAccountSession();
  const active = enabled && !!account;
  const overviewKey = strategyOverviewKey(account ?? "");
  const workKey = strategyWorkKey(account ?? "");
  const [expired, setExpired] = useState<string>();

  // Which account this hook serves right now. Every continuation that resumes
  // after an await checks it, so a late answer belonging to an account the
  // owner has left cannot write to a cache, expire the new session, or be
  // handed to a screen that now belongs to somebody else.
  const scope = useRef<string | null>(account);
  useLayoutEffect(() => {
    scope.current = account;
  }, [account]);
  const inScope = useCallback((owner: string) => scope.current === owner, []);

  useEffect(() => {
    if (active || !account) return;
    clearAccount(client, account);
  }, [active, account, client]);

  const query = useQuery({
    queryKey: overviewKey,
    queryFn: ({ signal }) => fetchOverview(account ?? "", signal),
    enabled: active,
    staleTime: 15_000,
    retry: false,
  });
  const { data: work } = useQuery<Work>({
    queryKey: workKey,
    queryFn: skipToken,
    gcTime: Infinity,
    structuralSharing: false,
  });

  useEffect(() => {
    if (active && isSessionFailure(query.error)) expire();
  }, [active, expire, query.error]);

  const refresh = useCallback(async () => {
    if (!account) return;
    await client.invalidateQueries({ queryKey: overviewKey, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account]);

  /**
   * Sends one command. `pending` carries the identity, so a retry sends the
   * same bytes and the database answers with the original result.
   */
  const send = useCallback(
    async (pending: Pending): Promise<CommandOutcome> => {
      const owner = pending.account;
      if (!inScope(owner))
        return { status: "uncertain", message: uncertainMessage };
      const controller = new AbortController();
      const put = (next: Work) =>
        client.setQueryData<Work>(strategyWorkKey(owner), next);
      const current = () =>
        inScope(owner) &&
        client.getQueryData<Work>(strategyWorkKey(owner))?.controller ===
          controller;
      put({
        phase: "sending",
        message: `${pending.description}…`,
        intent: pending.intent,
        controller,
        pending,
      });
      try {
        const result = await request(
          owner,
          { action: "command", command: pending.command },
          commandResponseSchema,
          controller.signal,
        );
        if (result.commandId !== pending.command.commandId)
          throw new Error("unmatched-receipt");
        // An answer arriving after the owner left is written nowhere: the
        // command still ran, and that account reconciles from the server when
        // it is next read.
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        // The receipt carries identifiers only. The current state is read back,
        // which also covers a replayed original result.
        await client.cancelQueries({ queryKey: overviewKey, exact: true });
        await client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        put({
          phase: "done",
          message: `${pending.description} saved.`,
          intent: pending.intent,
        });
        return { status: "ok", result };
      } catch (error) {
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        const outcome = classifyOutcome(
          error instanceof StrategyError
            ? { status: error.status, code: error.code }
            : null,
        );
        if (outcome.kind === "rejected") {
          if (
            error instanceof StrategyError &&
            isSessionFailure(error) &&
            error.code !== "forbidden"
          )
            expire();
          const message = strategyMessage(outcome.code);
          // A refusal is a definite answer: the identity is spent, so the
          // command is not offered for retry.
          if (outcome.review)
            await client.invalidateQueries({
              queryKey: strategyPrivateKey(owner),
            });
          if (!current())
            return { status: "uncertain", message: uncertainMessage };
          put({
            phase: outcome.review ? "review" : "rejected",
            message,
            intent: pending.intent,
          });
          return {
            status: "rejected",
            code: outcome.code,
            message,
            review: outcome.review,
          };
        }
        // Aborting or losing the client proves nothing about the server: the
        // mutation may well have been committed, so the identity is held for a
        // retry rather than treated as a change that did not happen.
        put({
          phase: "uncertain",
          message: uncertainMessage,
          intent: pending.intent,
          pending,
        });
        return { status: "uncertain", message: uncertainMessage };
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, expire, inScope, account],
  );

  /**
   * Submits one workflow's command. `intent` names the workflow, so a second
   * attempt at the very same confirmation reuses its identity and replays,
   * while anything else is refused rather than quietly started under a new one.
   */
  const run = useCallback(
    async (
      intent: string,
      generation: string,
      operation: Operation,
      description: string,
    ): Promise<CommandOutcome> => {
      if (!account)
        return {
          status: "rejected",
          code: "forbidden",
          message: strategyMessage("forbidden"),
          review: false,
        };
      const latest = client.getQueryData<Work>(workKey);
      // One command at a time: a second click never opens a second mutation.
      if (latest?.phase === "sending")
        return { status: "busy", message: busyMessage };
      const held = latest?.phase === "uncertain" ? latest.pending : undefined;
      if (held) {
        const identical =
          held.intent === intent &&
          held.account === account &&
          held.command.generation === generation &&
          sameCommandInput(held.command.operation, operation);
        // Changed input, or a different workflow, must not inherit an identity
        // whose outcome is unknown. The owner settles that one first.
        if (!identical)
          return {
            status: "blocked",
            message: blockedMessage,
            intent: held.intent,
          };
        // An identity the database would no longer replay is never reissued: a
        // new one could commit the very same change a second time.
        if (!canRetryCommand(held.command.commandId)) {
          setExpired(held.command.commandId);
          return {
            status: "rejected",
            code: "command-outside-window",
            message: expiredMessage,
            review: true,
          };
        }
        return send(held);
      }
      return send({
        intent,
        account,
        description,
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
  const canRetry = !!pending && pendingId !== expired;

  const retry = useCallback(() => {
    const latest = client.getQueryData<Work>(workKey);
    if (latest?.phase !== "uncertain" || !latest.pending)
      return Promise.resolve<CommandOutcome>({
        status: "uncertain",
        message: uncertainMessage,
      });
    const id = latest.pending.command.commandId;
    if (!canRetryCommand(id)) {
      setExpired(id);
      return Promise.resolve<CommandOutcome>({
        status: "rejected",
        code: "command-outside-window",
        message: expiredMessage,
        review: true,
      });
    }
    return send(latest.pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account, send]);

  /**
   * The explicit way out of an unresolved outcome: read the current state from
   * the server first, then release the identity. Only afterwards can a changed
   * or different command start, and it starts as a new command.
   */
  const discard = useCallback(async () => {
    if (!account) return;
    const owner = account;
    if (client.getQueryData<Work>(workKey)?.phase !== "uncertain") return;
    await client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
    if (!inScope(owner)) return;
    // setQueryData ignores an undefined value, so the entry has to go.
    client.removeQueries({ queryKey: workKey, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, client, inScope]);

  const clearWork = useCallback(() => {
    const latest = client.getQueryData<Work>(workKey);
    if (latest?.phase === "sending" || latest?.phase === "uncertain") return;
    client.removeQueries({ queryKey: workKey, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account]);

  /** A preview carries no identity: it commits nothing and may be re-run. */
  const preview = useCallback(
    async (input: Preview): Promise<PreviewResult> => {
      if (!account) throw new StrategyError("forbidden", 403);
      const owner = account;
      const result = await request(
        owner,
        { action: "preview", preview: input },
        previewResponseSchema,
      );
      // Material built for one account is never handed to the next one.
      if (!inScope(owner)) throw new StrategyError("account-changed", 403);
      return result;
    },
    [account, inScope],
  );

  /** The owner's own current link, read only after a request exists. */
  const link = useCallback(
    async (requestId: string): Promise<LinkResult> => {
      if (!account) throw new StrategyError("forbidden", 403);
      const owner = account;
      const result = await request(
        owner,
        { action: "link", requestId },
        linkResponseSchema,
      );
      if (!inScope(owner)) throw new StrategyError("account-changed", 403);
      return result;
    },
    [account, inScope],
  );

  const overview: Overview | undefined = query.data;
  const status: "disabled" | "loading" | "unavailable" | "ready" = !active
    ? "disabled"
    : overview
      ? "ready"
      : query.isPending
        ? "loading"
        : "unavailable";

  return {
    overview,
    status,
    error: query.error instanceof StrategyError ? query.error : undefined,
    busy: work?.phase === "sending",
    work,
    canRetry,
    run,
    retry,
    discard,
    clearWork,
    preview,
    link,
    refresh,
  };
}

/**
 * One request of the signed-in owner, with its snapshot and version history.
 *
 * A definitive refusal retires what was read: a request deleted elsewhere, one
 * this account may not see, or an installation that stopped serving the feature
 * must not leave private detail, a link or mutation controls on screen. A
 * transport failure is a different thing — it proves nothing — so the last good
 * read is kept and reported as stale.
 */
export function useStrategyRequestDetail(
  account: string | null,
  requestId: string | null,
  enabled: boolean,
) {
  const client = useQueryClient();
  const { expire } = useAccountSession();
  const active = enabled && !!account && !!requestId;
  const key = strategyDetailKey(account ?? "", requestId ?? "");
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `${endpoint}/${encodeURIComponent(requestId ?? "")}`,
        {
          cache: "no-store",
          headers: { [accountHeader]: account ?? "" },
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        },
      );
      if (!response.ok) throw await readFailure(response);
      return requestDetailSchema.parse(await response.json());
    },
    enabled: active,
    staleTime: 15_000,
    retry: false,
  });
  useEffect(() => {
    if (active && isSessionFailure(query.error)) expire();
  }, [active, expire, query.error]);

  const gone = active && isDefinitiveRefusal(query.error);
  useEffect(() => {
    if (gone) client.removeQueries({ queryKey: key, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, client, account, requestId]);

  const detail: Detail | undefined = gone ? undefined : query.data;
  return {
    detail,
    status: !active
      ? ("disabled" as const)
      : gone
        ? ("unavailable" as const)
        : detail
          ? ("ready" as const)
          : query.isPending
            ? ("loading" as const)
            : ("unavailable" as const),
    /** The last read failed for a reason that proves nothing about the state. */
    stale: !!detail && !!query.error && !gone,
    error: query.error instanceof StrategyError ? query.error : undefined,
  };
}

/**
 * The unread count for the navigation badge. It reads the very same overview
 * cache entry the workspace uses, so showing the badge costs no extra request
 * and the two can never disagree. No command state is created here.
 */
export function useStrategyUnread(account: string | null, enabled: boolean) {
  const active = enabled && !!account;
  const { data } = useQuery({
    queryKey: strategyOverviewKey(account ?? ""),
    queryFn: ({ signal }) => fetchOverview(account ?? "", signal),
    enabled: active,
    staleTime: 15_000,
    retry: false,
  });
  return active ? (data?.unread ?? 0) : 0;
}
