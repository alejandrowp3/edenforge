"use client";

import {
  skipToken,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { canRetryCommand, classifyOutcome, retryDeadline } from "./commands";
import {
  strategyDetailKey,
  strategyOverviewKey,
  strategyPrivateKey,
  strategyWorkKey,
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
  | { status: "uncertain"; message: string };

type Pending = { command: StrategyCommand; description: string };
type Work = {
  phase: "sending" | "done" | "rejected" | "review" | "uncertain";
  message: string;
  controller?: AbortController;
  pending?: Pending;
};

const uncertainMessage =
  "The outcome of that change is unknown. Retry the same attempt, or reload to see the current state.";

/** Every private entry of an account that is no longer signed in. */
function clearAccount(client: QueryClient, account: string) {
  const key = strategyPrivateKey(account);
  void client.cancelQueries({ queryKey: key });
  client.removeQueries({ queryKey: key });
}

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
 * request. A command identity is minted once per submission and kept for the
 * life of that submission, so an ambiguous failure can be retried as the same
 * command and replay the original result instead of running twice.
 */
export function useStrategyRequests(account: string | null, enabled: boolean) {
  const client = useQueryClient();
  const { expire } = useAccountSession();
  const active = enabled && !!account;
  const overviewKey = strategyOverviewKey(account ?? "");
  const workKey = strategyWorkKey(account ?? "");

  // Private state follows the account. Leaving one cancels its reads and drops
  // them, so nothing of the previous owner survives into the next session.
  const scope = useRef<string | null>(account);
  useEffect(() => {
    if (scope.current === account) return;
    const previous = scope.current;
    scope.current = account;
    if (previous) clearAccount(client, previous);
  }, [account, client]);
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

  const setWork = useCallback(
    (next: Work | undefined) => client.setQueryData<Work>(workKey, next),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, account],
  );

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
      if (!account)
        return {
          status: "rejected",
          code: "forbidden",
          message: strategyMessage("forbidden"),
          review: false,
        };
      const controller = new AbortController();
      const current = () =>
        client.getQueryData<Work>(workKey)?.controller === controller;
      setWork({
        phase: "sending",
        message: `${pending.description}…`,
        controller,
        pending,
      });
      try {
        const result = await request(
          account,
          { action: "command", command: pending.command },
          commandResponseSchema,
          controller.signal,
        );
        if (result.commandId !== pending.command.commandId)
          throw new Error("unmatched-receipt");
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        // The receipt carries identifiers only. The current state is read back,
        // which also covers a replayed original result.
        await client.cancelQueries({ queryKey: overviewKey, exact: true });
        await client.invalidateQueries({
          queryKey: strategyPrivateKey(account),
        });
        setWork({ phase: "done", message: `${pending.description} saved.` });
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
              queryKey: strategyPrivateKey(account),
            });
          setWork({
            phase: outcome.review ? "review" : "rejected",
            message,
          });
          return {
            status: "rejected",
            code: outcome.code,
            message,
            review: outcome.review,
          };
        }
        setWork({ phase: "uncertain", message: uncertainMessage, pending });
        return { status: "uncertain", message: uncertainMessage };
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [account, client, expire, setWork],
  );

  /** A fresh identity per submission; changed input therefore never replays. */
  const run = useCallback(
    (generation: string, operation: Operation, description: string) =>
      send({
        command: {
          generation,
          commandId: newStrategyCommandId(),
          operation,
        },
        description,
      }),
    [send],
  );

  const pending = work?.phase === "uncertain" ? work.pending : undefined;
  const pendingId = pending?.command.commandId;
  const [expired, setExpired] = useState<string>();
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
        message:
          "This attempt is too old to repeat. Reload to see the current state.",
        review: true,
      });
    }
    return send(latest.pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account, send]);

  const clearWork = useCallback(() => {
    const latest = client.getQueryData<Work>(workKey);
    if (latest?.phase === "sending" || latest?.phase === "uncertain") return;
    setWork(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account, setWork]);

  /** A preview carries no identity: it commits nothing and may be re-run. */
  const preview = useCallback(
    async (input: Preview): Promise<PreviewResult> => {
      if (!account) throw new StrategyError("forbidden", 403);
      return request(
        account,
        { action: "preview", preview: input },
        previewResponseSchema,
      );
    },
    [account],
  );

  /** The owner's own current link, read only after a request exists. */
  const link = useCallback(
    async (requestId: string): Promise<LinkResult> => {
      if (!account) throw new StrategyError("forbidden", 403);
      return request(
        account,
        { action: "link", requestId },
        linkResponseSchema,
      );
    },
    [account],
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
    clearWork,
    preview,
    link,
    refresh,
  };
}

/** One request of the signed-in owner, with its snapshot and version history. */
export function useStrategyRequestDetail(
  account: string | null,
  requestId: string | null,
  enabled: boolean,
) {
  const { expire } = useAccountSession();
  const active = enabled && !!account && !!requestId;
  const query = useQuery({
    queryKey: strategyDetailKey(account ?? "", requestId ?? ""),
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
  const detail: Detail | undefined = query.data;
  return {
    detail,
    status: !active
      ? ("disabled" as const)
      : detail
        ? ("ready" as const)
        : query.isPending
          ? ("loading" as const)
          : ("unavailable" as const),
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
