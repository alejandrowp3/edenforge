import { newStrategyCommandId } from "../api.ts";
import {
  canRetryCommand,
  classifyOutcome,
  heldRefusalMessage,
  sameCommandInput,
} from "../commands.ts";
import type { ContributorCommand } from "../contributor-api.ts";
import {
  contributionKey,
  contributionsKey,
  contributorWorkKey,
} from "../keys.ts";
import { contributorMessage } from "./messages.ts";

/**
 * The contributor command lifecycle (P7), kept free of React so its rules can be
 * tested directly. It follows P5:
 *
 * - One command per account at a time. The whole workflow is claimed before its
 *   first await, so the generation lookup that precedes the POST is serialized
 *   with it and a second click finds the claim.
 * - A command belongs to one workflow, its `intent` (`kind:proposalId`). Only that
 *   workflow can retry it, settle it or be completed by its receipt. Anything else
 *   is told an earlier attempt is unresolved and which proposal it belongs to.
 * - An unknown outcome keeps the command, so a retry carries the same identity and
 *   the same bytes. It is released only by a definite answer or by an explicit
 *   reconciliation that read the proposal and compared it with the attempt.
 * - Every continuation checks that it still owns the slot in the same account. A
 *   late answer never completes, clears or restores anything in a slot that a
 *   newer claim, another account or the account cleanup took over, and never
 *   expires a session that is no longer the one in scope.
 *
 * Nothing here is persisted: the command (which carries the capability for a
 * submit) lives in memory only.
 */

export type Operation = ContributorCommand["operation"];
export type Kind = Operation["kind"];
export type Receipt = {
  commandId: string;
  proposalId: string;
  revision: number;
  snapshotVersion: number;
  state: "active" | "withdrawn";
};
/** What reconciliation reads: the author's own current proposal. */
export type ProposalState = {
  alias: string;
  content: unknown;
  revision: number;
  snapshotVersion: number;
  state: "active" | "withdrawn";
};

export const intentFor = (kind: Kind, proposalId: string) =>
  `${kind}:${proposalId}`;

/** A refusal the server named, with the conflict detail it carries. Transport failures never become one. */
export class ContributorError extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail: { currentVersion?: number; currentRevision?: number };
  /** Not written by the service (an edge or proxy refusal): see `readCommandFailure`. */
  readonly transport: boolean;
  constructor(
    code: string,
    status: number,
    detail: ContributorError["detail"] = {},
    transport = false,
  ) {
    super(code);
    this.name = "ContributorError";
    this.code = code;
    this.status = status;
    this.detail = detail;
    this.transport = transport;
  }
}

/**
 * A refusal that settles a read (P5): signed out, not allowed, gone, retired or
 * not served. What was read before is no longer the truth. A transport failure
 * proves none of that.
 */
export const isDefinitiveRefusal = (error: unknown) =>
  error instanceof ContributorError &&
  [401, 403, 404, 410, 503].includes(error.status);

export type Pending = {
  intent: string;
  account: string;
  command: ContributorCommand;
};
export type Work = {
  /** preparing: claimed, reading the generation; sending: the POST is out; uncertain: no answer. */
  phase: "preparing" | "sending" | "uncertain";
  intent: string;
  controller?: AbortController;
  /** The command itself; absent only while a fresh workflow is preparing. */
  pending?: Pending;
  settling?: boolean;
};
/** What a screen may know about the held command. Never the payload. */
export type Held = {
  intent: string;
  kind: Kind;
  proposalId: string;
  phase: Work["phase"];
  settling: boolean;
  commandId?: string;
};
export const heldOf = (work: Work | null | undefined): Held | undefined => {
  if (!work) return undefined;
  const [kind, proposalId] = work.intent.split(":") as [Kind, string];
  return {
    intent: work.intent,
    kind,
    proposalId,
    phase: work.phase,
    settling: !!work.settling,
    commandId: work.pending?.command.commandId,
  };
};

export type Prepared = { generation: string; operation: Operation };
export type Outcome =
  | { status: "ok"; result: Receipt; sent: Operation }
  | {
      status: "rejected";
      code: string;
      message: string;
      detail: ContributorError["detail"];
    }
  /** It may or may not have run. The command is held so a retry replays it. */
  | { status: "uncertain"; message: string }
  /** Nothing was posted (the preparation failed or the workflow ended first). */
  | {
      status: "not-sent";
      code?: string;
      message: string;
      interrupted?: boolean;
    }
  | { status: "busy"; message: string }
  /** Another workflow's command is unresolved; nothing was sent. */
  | { status: "blocked"; message: string; held: Held };

/** committed: the proposal is what the attempt carried. absent: not there (yet). unattributed: changed, but not provably by it. */
export type Verdict = "committed" | "absent" | "unattributed";
export type Reconciled =
  | {
      status: "reconciled";
      verdict: Verdict;
      kind: Kind;
      proposalId: string;
      /** What the settled attempt carried, so a screen can tell it from later edits. */
      sent: Operation;
      /** The revision read, when the proposal exists. */
      revision?: number;
    }
  | { status: "failed"; message: string }
  | { status: "busy" }
  | { status: "none" };

export const uncertainMessage =
  "We couldn’t confirm whether that went through. Try the same attempt again, or check what was saved.";
const busyMessage = "That is already being sent.";
const blockedMessage =
  "An earlier attempt hasn’t been accounted for yet. Check what was saved for it first.";
const sameBlockedMessage =
  "Your earlier attempt hasn’t been accounted for yet, and this isn’t the same change. Check what was saved first.";
const expiredMessage =
  "That attempt is too old to repeat. Check what was saved before trying again.";
const interruptedMessage = "Nothing was sent.";
const prepareFailedMessage =
  "Your proposal couldn’t be sent. Check your connection and try again. Your draft is kept.";
export const settleFailedMessage =
  "We still couldn’t check what was saved. The attempt is kept; try again when the connection is back.";

/**
 * Whether the proposal now holds what the held attempt carried. Only the
 * authorized resource state counts: a higher revision alone could be another
 * device's change, and a missing proposal could still be on its way.
 */
export function judge(op: Operation, read: ProposalState | null): Verdict {
  if (!read) return op.kind === "submit" ? "absent" : "unattributed";
  if (op.kind === "withdraw") {
    if (read.state === "withdrawn") return "committed";
    return read.revision === op.expectedRevision ? "absent" : "unattributed";
  }
  const carried =
    read.state === "active" &&
    read.snapshotVersion === op.expectedSnapshotVersion &&
    sameCommandInput(
      { alias: read.alias, content: read.content },
      { alias: op.alias, content: op.content },
    );
  if (op.kind === "submit") return carried ? "committed" : "unattributed";
  if (read.revision === op.expectedRevision) return "absent";
  return read.revision > op.expectedRevision && carried
    ? "committed"
    : "unattributed";
}

export type Store = {
  get(key: readonly unknown[]): Work | null | undefined;
  set(key: readonly unknown[], value: Work | null): void;
  invalidate(key: readonly unknown[]): Promise<void>;
};
export type Port = {
  post(
    account: string,
    command: ContributorCommand,
    signal: AbortSignal,
  ): Promise<Receipt>;
  read(
    account: string,
    proposalId: string,
    signal: AbortSignal,
  ): Promise<ProposalState>;
};

export function contributorCommands({
  store,
  port,
  account,
  inScope,
  inSession = inScope,
  expire,
  now = () => Date.now(),
}: {
  store: Store;
  port: Port;
  account: string;
  /**
   * Whether a screen of this account may start or drive work now: it is on
   * screen and its account is the one signed in. Checked when run, retry or
   * reconcile is called, never by a continuation.
   */
  inScope: (owner: string) => boolean;
  /**
   * Whether this account is still the signed-in one, whether or not the screen
   * that started the work is still mounted. A command already posted belongs
   * to the account and its session, not to the screen.
   */
  inSession?: (owner: string) => boolean;
  /** Called only for a 401 that belongs to the account in scope. */
  expire: () => void;
  now?: () => number;
}) {
  const key = contributorWorkKey(account);
  // A continuation owns its work while the session is still this account's
  // and the slot still holds its controller. The account cleanup drops the
  // slot with the session (sign-out, switch, expiry), and a newer claim
  // replaces the controller, so old work never lands in a new session, even
  // A → B → A. Leaving a screen ends neither: the command still reaches a
  // terminal or uncertain state for the account that sent it.
  const owns = (controller: AbortController) =>
    inSession(account) && store.get(key)?.controller === controller;
  const busy = (work: Work | null | undefined) =>
    !!work && (work.phase !== "uncertain" || !!work.settling);
  /**
   * A 401 ends the session only when the continuation that received it still
   * owns its command in the account in scope. Callers decide ownership before
   * they write anything, so a slot the account cleanup removed (or a newer
   * claim took over) never expires whichever session is current now, even when
   * that is the same account signed in again.
   */
  const sessionEnded = (error: unknown, owned: boolean) => {
    if (
      owned &&
      error instanceof ContributorError &&
      error.status === 401 &&
      !error.transport &&
      inSession(account)
    )
      expire();
  };

  async function send(
    pending: Pending,
    controller: AbortController,
    /** This identity was sent before and its outcome is still unknown. */
    replay = false,
  ): Promise<Outcome> {
    const op = pending.command.operation;
    store.set(key, {
      phase: "sending",
      intent: pending.intent,
      controller,
      pending,
    });
    try {
      const result = await port.post(
        account,
        pending.command,
        controller.signal,
      );
      // A receipt only completes the attempt it answers.
      if (
        result.commandId !== pending.command.commandId ||
        result.proposalId !== op.proposalId
      )
        throw new Error("unmatched-receipt");
      if (!owns(controller))
        return { status: "uncertain", message: uncertainMessage };
      store.set(key, null);
      await store.invalidate(contributionsKey(account));
      await store.invalidate(contributionKey(account, op.proposalId));
      return { status: "ok", result, sent: op };
    } catch (error) {
      // Aborted by the account cleanup or overtaken: an abandoned request proves
      // nothing about the server, and the slot is no longer this attempt's.
      if (!owns(controller))
        return { status: "uncertain", message: uncertainMessage };
      const outcome = classifyOutcome(
        error instanceof ContributorError
          ? {
              status: error.status,
              code: error.code,
              transport: error.transport,
            }
          : null,
        replay,
      );
      if (outcome.kind === "rejected") {
        sessionEnded(error, true);
        store.set(key, null);
        return {
          status: "rejected",
          code: outcome.code,
          message: contributorMessage(outcome.code),
          detail: error instanceof ContributorError ? error.detail : {},
        };
      }
      store.set(key, { phase: "uncertain", intent: pending.intent, pending });
      return {
        status: "uncertain",
        message: outcome.refused
          ? heldRefusalMessage(outcome.refused)
          : uncertainMessage,
      };
    }
  }

  /**
   * Starts a workflow: claims the slot, prepares (reads the generation) under the
   * claim's signal, then posts. The same unresolved workflow with identical input
   * replays its held command; anything else is refused until it is settled.
   */
  async function run(
    intent: string,
    prepare: (signal: AbortSignal) => Promise<Prepared>,
  ): Promise<Outcome> {
    if (!inScope(account))
      return {
        status: "not-sent",
        message: interruptedMessage,
        interrupted: true,
      };
    const latest = store.get(key);
    if (busy(latest)) return { status: "busy", message: busyMessage };
    const held = latest?.phase === "uncertain" ? latest.pending : undefined;
    if (latest && latest.intent !== intent)
      return {
        status: "blocked",
        message: blockedMessage,
        held: heldOf(latest)!,
      };
    const controller = new AbortController();
    store.set(key, { phase: "preparing", intent, controller, pending: held });
    const putBack = () =>
      store.set(
        key,
        held ? { phase: "uncertain", intent, pending: held } : null,
      );
    let prepared: Prepared;
    try {
      prepared = await prepare(controller.signal);
    } catch (error) {
      if (!owns(controller))
        return {
          status: "not-sent",
          message: interruptedMessage,
          interrupted: true,
        };
      putBack();
      sessionEnded(error, true);
      return {
        status: "not-sent",
        ...(error instanceof ContributorError ? { code: error.code } : {}),
        message:
          error instanceof ContributorError
            ? contributorMessage(error.code)
            : prepareFailedMessage,
      };
    }
    // The workflow ended (navigation, account change, cleanup) while it was
    // preparing: it never starts a command after that.
    if (!owns(controller))
      return {
        status: "not-sent",
        message: interruptedMessage,
        interrupted: true,
      };
    if (held) {
      const identical =
        held.account === account &&
        held.command.generation === prepared.generation &&
        sameCommandInput(held.command.operation, prepared.operation);
      if (!identical) {
        putBack();
        return {
          status: "blocked",
          message: sameBlockedMessage,
          held: heldOf({ phase: "uncertain", intent, pending: held })!,
        };
      }
      if (!canRetryCommand(held.command.commandId, now())) {
        putBack();
        return {
          status: "rejected",
          code: "command-outside-window",
          message: expiredMessage,
          detail: {},
        };
      }
      return send(held, controller, true);
    }
    return send(
      {
        intent,
        account,
        command: {
          generation: prepared.generation,
          commandId: newStrategyCommandId(),
          operation: prepared.operation,
        },
      },
      controller,
    );
  }

  /** The same bytes again under the same identity, for the workflow that owns them only. */
  async function retry(intent: string): Promise<Outcome> {
    if (!inScope(account))
      return {
        status: "not-sent",
        message: interruptedMessage,
        interrupted: true,
      };
    const latest = store.get(key);
    if (busy(latest)) return { status: "busy", message: busyMessage };
    if (!latest?.pending || latest.phase !== "uncertain")
      return {
        status: "not-sent",
        message: interruptedMessage,
        interrupted: true,
      };
    if (latest.intent !== intent)
      return {
        status: "blocked",
        message: blockedMessage,
        held: heldOf(latest)!,
      };
    if (!canRetryCommand(latest.pending.command.commandId, now()))
      return {
        status: "rejected",
        code: "command-outside-window",
        message: expiredMessage,
        detail: {},
      };
    return send(latest.pending, new AbortController(), true);
  }

  /**
   * The explicit way out of an unknown outcome, for the workflow named: read the
   * proposal, compare it with the attempt, and only then release the identity.
   */
  async function reconcile(intent: string): Promise<Reconciled> {
    if (!inScope(account)) return { status: "none" };
    const latest = store.get(key);
    if (!latest?.pending || latest.phase !== "uncertain")
      return { status: "none" };
    if (latest.settling || latest.intent !== intent) return { status: "busy" };
    const held = latest.pending;
    const op = held.command.operation;
    const controller = new AbortController();
    store.set(key, { ...latest, controller, settling: true });
    try {
      let read: ProposalState | null;
      try {
        read = await port.read(account, op.proposalId, controller.signal);
      } catch (error) {
        if (
          op.kind === "submit" &&
          error instanceof ContributorError &&
          error.status === 404
        )
          read = null;
        else throw error;
      }
      if (!owns(controller)) return { status: "busy" };
      const verdict = judge(op, read);
      store.set(key, null);
      await store.invalidate(contributionsKey(account));
      await store.invalidate(contributionKey(account, op.proposalId));
      return {
        status: "reconciled",
        verdict,
        kind: op.kind,
        proposalId: op.proposalId,
        sent: op,
        ...(read ? { revision: read.revision } : {}),
      };
    } catch (error) {
      // Overtaken, cleaned up or another account: nothing is restored, nothing
      // expires and the screen is told nothing it should act on.
      if (!owns(controller)) return { status: "busy" };
      store.set(key, { phase: "uncertain", intent, pending: held });
      sessionEnded(error, true);
      return { status: "failed", message: settleFailedMessage };
    }
  }

  /**
   * The screen that started a workflow is gone before anything was posted: the
   * workflow stops there and never posts later. A command already sent is left
   * to finish, so its outcome is still held for the author to find.
   */
  function abandon(intent: string) {
    const latest = store.get(key);
    if (latest?.phase !== "preparing" || latest.intent !== intent) return;
    latest.controller?.abort();
    store.set(
      key,
      latest.pending
        ? { phase: "uncertain", intent, pending: latest.pending }
        : null,
    );
  }

  return { run, retry, reconcile, abandon };
}
