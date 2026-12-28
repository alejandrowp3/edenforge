"use client";

import {
  skipToken,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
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
  heldRefusalMessage,
  readCommandFailure,
  retryDeadline,
  sameCommandInput,
} from "./commands";
import {
  generationInForce,
  generationStanding,
  generationTick,
  observeGeneration,
} from "./generation";
import { reconcileVerdict, verdictNotice, type Verdict } from "./reconcile";
import {
  reviewCommandResponseSchema,
  type ReviewCommand,
  type ReviewCommandResponse,
} from "./review-api";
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
/** Moderation shares the requester's command slot: it moves the same request revision. */
export type ModerationOperation = Extract<
  ReviewCommand["operation"],
  { kind: "hide" | "restore" | "block" | "unblock" }
>;
type Operation = StrategyCommand["operation"] | ModerationOperation;
const moderationKinds = new Set(["hide", "restore", "block", "unblock"]);
const isModeration = (operation: Operation): operation is ModerationOperation =>
  moderationKinds.has(operation.kind);

const endpoint = "/api/strategy-requests";
const timeoutMs = 20_000;

/** A refusal the server named. Transport failures are never turned into one. */
export class StrategyError extends Error {
  readonly code: string;
  readonly status: number;
  /** Not written by the service (an edge or proxy refusal): see `readCommandFailure`. */
  readonly transport: boolean;
  constructor(code: string, status: number, transport = false) {
    super(code);
    this.name = "StrategyError";
    this.code = code;
    this.status = status;
    this.transport = transport;
  }
}
export const strategyMessage = (code: string) =>
  strategyErrorMessages[code] ?? strategyErrorFallback;

export const isSessionFailure = (error: unknown) =>
  error instanceof StrategyError &&
  (error.status === 401 || error.status === 403);

/**
 * A refusal that settles the question: the request is gone, this account may
 * not see it, or the installation does not serve the feature. Whatever was read
 * before is no longer the truth, so it is dropped rather than left on screen
 * with its controls live. A transport failure proves none of that, and keeps
 * what was read, marked stale.
 */
export const isDefinitiveRefusal = (error: unknown) =>
  error instanceof StrategyError &&
  (error.status === 401 ||
    error.status === 403 ||
    error.status === 404 ||
    error.status === 410 ||
    error.status === 503);

export async function readFailure(response: Response) {
  const payload: unknown = await response.json().catch(() => null);
  const failure = readCommandFailure(payload, response.status);
  return new StrategyError(failure.code, response.status, failure.transport);
}

export type CommandOutcome =
  | { status: "ok"; result: CommandResult | ReviewCommandResponse }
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
  command: {
    generation: string;
    commandId: string;
    operation: Operation;
  };
  description: string;
};
type Work = {
  phase: "sending" | "done" | "rejected" | "review" | "uncertain";
  message: string;
  intent?: string;
  controller?: AbortController;
  pending?: Pending;
  /**
   * An unresolved command is being accounted for against the server. The entry
   * is claimed before the first await, so a retry, another command or a second
   * reload all find it busy instead of racing it.
   */
  settling?: boolean;
};

/** What reading the current state established about an unresolved command. */
export type ReconcileOutcome =
  /**
   * The server was read. `verdict` says what it established about this very
   * command (see reconcile.ts); `committed` is true only when it proved it.
   */
  | { status: "reconciled"; committed: boolean; verdict: Verdict }
  /**
   * Nothing was established — the read failed, or it could not settle the
   * command (`unconfirmed`) — so the command is still held for a retry.
   */
  | { status: "failed"; message: string }
  /** There was nothing to settle, or something else is settling it. */
  | { status: "busy" };

export const uncertainMessage =
  "The outcome of that change is unknown. Retry the same attempt, or reload to see the current state.";
const busyMessage = "That change is already being sent.";
const blockedMessage =
  "An earlier change has not been accounted for yet. Retry it, or reload the current state, before starting another.";
const expiredMessage =
  "This attempt is too old to repeat. Reload to see the current state.";
const settlingMessage = "Reading the current state from the server…";
const settleMovedMessage =
  "EdenForge changed while the current state was being read, so that attempt is still unaccounted for. The change is kept; reload the current state again.";
const settleFailedMessage =
  "The current state could not be read, so that attempt is still unaccounted for. The change is kept; try again when the connection is back.";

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

/**
 * The overview as a cached read. Its answer is also an observation of the
 * recovery generation (generation.ts), unless the read was cancelled with its
 * account on the way.
 */
async function readOverview(
  client: QueryClient,
  account: string,
  signal: AbortSignal,
) {
  const sentAt = generationTick();
  const overview = await fetchOverview(account, signal);
  if (!signal.aborted)
    observeGeneration(client, account, overview.generation, sentAt);
  return overview;
}

async function fetchDetail(
  account: string,
  requestId: string,
  signal?: AbortSignal,
) {
  const response = await fetch(`${endpoint}/${encodeURIComponent(requestId)}`, {
    cache: "no-store",
    headers: { [accountHeader]: account },
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw await readFailure(response);
  return requestDetailSchema.parse(await response.json());
}

/** Where one command is sent, and what its receipt looks like. */
function commandRoute(pending: Pending) {
  const operation = pending.command.operation;
  return isModeration(operation)
    ? {
        url: `${endpoint}/${encodeURIComponent(operation.requestId)}/moderation`,
        schema: reviewCommandResponseSchema as z.ZodType<
          CommandResult | ReviewCommandResponse
        >,
      }
    : {
        url: endpoint,
        schema: commandResponseSchema as z.ZodType<
          CommandResult | ReviewCommandResponse
        >,
      };
}

async function sendCommand(
  account: string,
  pending: Pending,
  signal: AbortSignal,
) {
  const route = commandRoute(pending);
  const result = await post(
    account,
    route.url,
    { action: "command", command: pending.command },
    route.schema,
    signal,
  );
  if (result.commandId !== pending.command.commandId)
    throw new Error("unmatched-receipt");
  return result;
}

/**
 * A definitive refusal settles the question, so asking again would only repeat
 * it. The identity that was refused is remembered: the query stops instead of
 * failing in a loop, what was read is dropped, and only an explicit retry or a
 * different account starts it again. A transport failure never reaches here.
 */
function useRefusalGate(signature: string) {
  const [refused, setRefused] = useState<string>();
  const note = useCallback(
    (error: unknown) => {
      if (isDefinitiveRefusal(error)) setRefused(signature);
    },
    [signature],
  );
  const reset = useCallback(() => setRefused(undefined), []);
  return { closed: refused === signature, note, reset };
}

function request<T>(
  account: string,
  body: unknown,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  return post(account, endpoint, body, schema, signal);
}

async function post<T>(
  account: string,
  url: string,
  body: unknown,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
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

  // One live controller per account: anything the hook starts outside a query
  // is aborted when the workspace unmounts or the account changes, so a slow
  // preview or link cannot continue into somebody else's session.
  const live = useRef<AbortController>(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    live.current = controller;
    return () => controller.abort();
  }, [account]);

  const gate = useRefusalGate(account ?? "");
  const query = useQuery({
    queryKey: overviewKey,
    queryFn: ({ signal }) => readOverview(client, account ?? "", signal),
    enabled: active && !gate.closed,
    staleTime: 15_000,
    retry: false,
  });
  // null is "nothing is held": a written value, so every reader is told. A
  // removal would only reach a screen that re-rendered for some other reason.
  const { data: held } = useQuery<Work | null>({
    queryKey: workKey,
    queryFn: skipToken,
    gcTime: Infinity,
    structuralSharing: false,
  });
  const work = held ?? undefined;
  const release = useCallback(
    (key: readonly unknown[]) => client.setQueryData<Work | null>(key, null),
    [client],
  );

  useEffect(() => {
    if (active && isSessionFailure(query.error)) expire();
  }, [active, expire, query.error]);

  // The overview is private, and the navigation badge reads this very entry, so
  // a definitive refusal retires both: no stale summaries, no stale unread
  // count and no live mutation entry points anywhere in the application.
  const noteRefusal = gate.note;
  useEffect(() => {
    if (active) noteRefusal(query.error);
  }, [active, noteRefusal, query.error]);
  const gone = active && (gate.closed || isDefinitiveRefusal(query.error));
  useEffect(() => {
    if (gone) client.removeQueries({ queryKey: overviewKey, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, client, account]);

  const resetGate = gate.reset;
  const refresh = useCallback(async () => {
    if (!account) return;
    // An explicit retry is the one thing that reopens a refused read.
    resetGate();
    await client.invalidateQueries({ queryKey: overviewKey, exact: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account, resetGate]);

  /**
   * Sends one command. `pending` carries the identity, so a retry sends the
   * same bytes and the database answers with the original result.
   */
  const send = useCallback(
    async (
      pending: Pending,
      /** This identity was sent before and its outcome is still unknown. */
      replay = false,
    ): Promise<CommandOutcome> => {
      const owner = pending.account;
      if (!inScope(owner))
        return { status: "uncertain", message: uncertainMessage };
      // A command belongs to the recovery generation it was confirmed in. Once
      // the account's reads have observed another one — or cannot say which is
      // in force — it is not sent: not as it is, and never rewritten for the
      // new generation (F43-1). Nothing is written either, so a held command
      // stays held under its identity for "Reload the current state".
      const retired = () =>
        !generationInForce(client, owner, pending.command.generation);
      if (retired()) {
        void client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
        return {
          status: "rejected",
          code: "stale-generation",
          message: strategyMessage("stale-generation"),
          review: true,
        };
      }
      /**
       * The answer of a command whose generation was retired while it was on
       * its way says nothing about the current one: it is neither shown as a
       * success, nor allowed to end the session, nor taken as a refusal. The
       * command is kept as unaccounted for, under its own identity.
       */
      const obsolete = (): CommandOutcome => {
        put({
          phase: "uncertain",
          message: uncertainMessage,
          intent: pending.intent,
          pending,
        });
        return { status: "uncertain", message: uncertainMessage };
      };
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
        const result = await sendCommand(owner, pending, controller.signal);
        // An answer arriving after the owner left is written nowhere: the
        // command still ran, and that account reconciles from the server when
        // it is next read.
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        if (retired()) return obsolete();
        // The receipt carries identifiers only. The current state is read back,
        // which also covers a replayed original result.
        await client.cancelQueries({ queryKey: overviewKey, exact: true });
        await client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        // The reads just made may be the ones that observe a new generation:
        // asked again before the outcome is published (F43-3).
        if (retired()) return obsolete();
        put({
          phase: "done",
          message: `${pending.description} saved.`,
          intent: pending.intent,
        });
        return { status: "ok", result };
      } catch (error) {
        if (!current())
          return { status: "uncertain", message: uncertainMessage };
        if (retired()) return obsolete();
        const outcome = classifyOutcome(
          error instanceof StrategyError
            ? {
                status: error.status,
                code: error.code,
                transport: error.transport,
              }
            : null,
          replay,
        );
        if (outcome.kind === "rejected") {
          // An edge refusal is not the service ending the session (F44-1).
          if (
            error instanceof StrategyError &&
            !error.transport &&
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
          // Likewise for a refusal that waited for a read (F43-3) — except the
          // refusal that says exactly this: `stale-generation` is the server
          // naming the change the refresh has just observed, and it stays true.
          if (outcome.code !== "stale-generation" && retired())
            return obsolete();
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
        // retry rather than treated as a change that did not happen. A retry
        // refused at the edge says the same about the earlier attempt (F44-1).
        const held = outcome.refused
          ? heldRefusalMessage(outcome.refused)
          : uncertainMessage;
        put({
          phase: "uncertain",
          message: held,
          intent: pending.intent,
          pending,
        });
        return { status: "uncertain", message: held };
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
      // One command at a time: a second click never opens a second mutation,
      // and nothing starts while an earlier one is being accounted for.
      if (latest?.phase === "sending" || latest?.settling)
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
        return send(held, true);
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
  const canRetry = !!pending && pendingId !== expired && !work?.settling;

  const retry = useCallback(() => {
    const latest = client.getQueryData<Work>(workKey);
    // A reload already in progress owns this command until it is done.
    if (latest?.phase === "sending" || latest?.settling)
      return Promise.resolve<CommandOutcome>({
        status: "busy",
        message: busyMessage,
      });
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
    return send(latest.pending, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, account, send]);

  /**
   * The explicit way out of an unresolved outcome: read the current state from
   * the server first, then release the identity. Only afterwards can a changed
   * or different command start, and it starts as a new command.
   */
  const discard = useCallback(async (): Promise<ReconcileOutcome> => {
    if (!account) return { status: "busy" };
    const owner = account;
    const key = strategyWorkKey(owner);
    const latest = client.getQueryData<Work>(key);
    if (latest?.phase !== "uncertain" || !latest.pending || latest.settling)
      return { status: "busy" };
    const held = latest.pending;
    const controller = new AbortController();
    // Claimed before the first await, so a retry, another command or a second
    // reload all see a command that is being settled and do not touch it.
    client.setQueryData<Work>(key, {
      ...latest,
      message: settlingMessage,
      controller,
      settling: true,
    });
    // Still this reload's own claim, in this account: a delayed answer can
    // never release a newer command or anything another session started.
    const mine = () =>
      inScope(owner) &&
      client.getQueryData<Work>(key)?.controller === controller;
    try {
      const sentAt = generationTick();
      const fresh = await fetchOverview(owner, controller.signal);
      if (!mine()) return { status: "busy" };
      // An answer from a generation that is not in force — retired by another
      // read while this one was on its way, or one of several that cannot be
      // ordered — establishes nothing about the held command. It is neither
      // shown nor reconciled against; the command stays held.
      if (!observeGeneration(client, owner, fresh.generation, sentAt)) {
        client.setQueryData<Work>(key, latest);
        void client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
        return { status: "failed", message: settleMovedMessage };
      }
      client.setQueryData<Overview>(strategyOverviewKey(owner), fresh);
      /**
       * Whether a verdict reached against `fresh` may still be published
       * (F43-3): its generation can be retired while the replay is on its way
       * or by the final refresh. With another generation definitely in force
       * the receipts read belong to a state that is gone, so nothing ties the
       * current one to this command: `unattributed`. With none in force
       * nothing can be concluded, and the command stays held.
       */
      const standing = () =>
        generationStanding(client, owner, fresh.generation);
      const keep = (): ReconcileOutcome => {
        client.setQueryData<Work>(key, latest);
        void client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
        return { status: "failed", message: settleMovedMessage };
      };
      // The held identity, replayed with its exact bytes where the receipt
      // contract can still answer. A moved revision alone proves nothing: a
      // hide or a block moves it too.
      let verdict = await reconcileVerdict(held.command, fresh, {
        readRevision: async (id) =>
          (await fetchDetail(owner, id, controller.signal)).revision,
        replay: async () => {
          // Checked at the moment of sending: a generation retired since the
          // overview was read is never replayed into. The server would answer
          // the same; nothing ties the current state to this command.
          if (!generationInForce(client, owner, held.command.generation))
            return { ok: false, code: "stale-generation" };
          try {
            await sendCommand(owner, held, controller.signal);
            // Asked again once the answer is here: a receipt from a
            // generation retired meanwhile settles nothing.
            return generationInForce(client, owner, held.command.generation)
              ? { ok: true }
              : { ok: false, code: "stale-generation" };
          } catch (error) {
            // Only the service's own refusal settles the replay; an edge
            // refusal leaves the identity held (F44-1).
            if (
              error instanceof StrategyError &&
              error.status < 500 &&
              !error.transport
            )
              return { ok: false, code: error.code };
            throw error;
          }
        },
        replayable: canRetryCommand(held.command.commandId),
      });
      if (!mine()) return { status: "busy" };
      if (standing() === "ambiguous") return keep();
      if (standing() === "moved") verdict = "unattributed";
      if (verdict === "unconfirmed") {
        // Nothing settles it yet: the identity stays held for an explicit
        // retry of the same bytes, and the screen shows what the server holds.
        client.setQueryData<Work>(key, latest);
        void client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
        return { status: "failed", message: verdictNotice.unconfirmed.message };
      }
      await client.invalidateQueries({ queryKey: strategyPrivateKey(owner) });
      if (!mine()) return { status: "busy" };
      // Asked once more before the identity is released: the refresh above
      // may be what observed the change.
      if (standing() === "ambiguous") return keep();
      if (standing() === "moved") verdict = "unattributed";
      // Only a read that settled it releases the identity.
      release(key);
      return {
        status: "reconciled",
        committed: verdict === "committed",
        verdict,
      };
    } catch {
      // Nothing was established. The command stays exactly as it was, so it can
      // still be retried under its own identity.
      if (mine()) client.setQueryData<Work>(key, latest);
      return { status: "failed", message: settleFailedMessage };
    }
  }, [account, client, inScope, release]);

  const clearWork = useCallback(() => {
    const latest = client.getQueryData<Work>(workKey);
    if (
      latest?.phase === "sending" ||
      latest?.phase === "uncertain" ||
      latest?.settling
    )
      return;
    release(workKey);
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
        live.current.signal,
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
        live.current.signal,
      );
      if (!inScope(owner)) throw new StrategyError("account-changed", 403);
      return result;
    },
    [account, inScope],
  );

  const overview: Overview | undefined = gone ? undefined : query.data;
  const status: "disabled" | "loading" | "unavailable" | "ready" = !active
    ? "disabled"
    : gone
      ? "unavailable"
      : overview
        ? "ready"
        : query.isPending
          ? "loading"
          : "unavailable";

  return {
    overview,
    status,
    /** The last read failed for a reason that proves nothing about the state. */
    stale: !!overview && !!query.error && !gone,
    /** The overview is being read again. */
    fetching: query.isFetching,
    error: query.error instanceof StrategyError ? query.error : undefined,
    busy: work?.phase === "sending" || !!work?.settling,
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
  const gate = useRefusalGate(`${account ?? ""}|${requestId ?? ""}`);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      fetchDetail(account ?? "", requestId ?? "", signal),
    enabled: active && !gate.closed,
    staleTime: 15_000,
    retry: false,
  });
  useEffect(() => {
    if (active && isSessionFailure(query.error)) expire();
  }, [active, expire, query.error]);

  const noteRefusal = gate.note;
  useEffect(() => {
    if (active) noteRefusal(query.error);
  }, [active, noteRefusal, query.error]);
  const gone = active && (gate.closed || isDefinitiveRefusal(query.error));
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
    /** The detail is being read again. */
    fetching: query.isFetching,
    error: query.error instanceof StrategyError ? query.error : undefined,
  };
}

/**
 * The unread count for the navigation badge. It reads the very same overview
 * cache entry the workspace uses, so showing the badge costs no extra request
 * and the two can never disagree. No command state is created here.
 */
export function useStrategyUnread(account: string | null, enabled: boolean) {
  const client = useQueryClient();
  const active = enabled && !!account;
  const gate = useRefusalGate(account ?? "");
  const { data, error } = useQuery({
    queryKey: strategyOverviewKey(account ?? ""),
    queryFn: ({ signal }) => readOverview(client, account ?? "", signal),
    enabled: active && !gate.closed,
    staleTime: 15_000,
    retry: false,
  });
  const noteRefusal = gate.note;
  useEffect(() => {
    if (active) noteRefusal(error);
  }, [active, noteRefusal, error]);
  // A count this account may no longer read is not shown as the last one seen.
  if (!active || gate.closed || isDefinitiveRefusal(error)) return 0;
  return data?.unread ?? 0;
}
