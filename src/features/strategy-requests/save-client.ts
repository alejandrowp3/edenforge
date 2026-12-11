import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { accountHeader } from "../collection/cloud-model.ts";
import type { TeamCommand } from "../team-builder/cloud-contract.ts";
import { newStrategyCommandId } from "./api.ts";
import { edgeRefusal, readCommandFailure } from "./commands.ts";
import { generationInForce } from "./generation.ts";
import { strategySaveKey } from "./keys.ts";

/**
 * Save to my teams (P9b), the client side. Two separate commands, in order:
 *
 * 1. The copy (`import-proposal` on `/api/teams`). The server decides it from
 *    the proposal as committed, never from what this client read, and files it
 *    under the proposal revision's own origin. A second save of the same
 *    revision, by retry, by a fresh command after a reload, or from another
 *    tab, returns the copy that already exists. So an unknown outcome is always
 *    safe to repeat, and nothing here has to be persisted across a reload.
 * 2. The saved marker (`save` on the P9a moderation endpoint), sent only after
 *    a confirmed copy and only for the revision that was copied. It has its own
 *    24-hour receipts and daily budget. A marker that fails never undoes or
 *    repeats a copy; it is reported as a partial outcome and can be sent again.
 *
 * Both commands are held until their outcome is known, so a retry repeats the
 * same command identity exactly, as every P9a command does.
 */

export type SaveTarget = {
  account: string;
  /** The recovery generation the reader's coherent read was taken at. */
  generation: string;
  requestId: string;
  proposalId: string;
  revision: number;
};

export type HeldSave = {
  target: SaveTarget;
  copy: TeamCommand;
  /** Set once the copy is confirmed: the team it produced. */
  saved?: { teamId: string; copy: "created" | "existing" };
  /** The marker command, once one was sent; kept until it is confirmed. */
  marker?: { commandId: string };
  /** The copy command was sent before without a known outcome (F44-1). */
  copySent?: boolean;
};

/** Every held save of one account, by proposal revision. Lives in the account's query cache. */
export type SaveWork = { saves: Map<string, HeldSave> };

export const saveSlot = (target: SaveTarget) =>
  `${target.requestId}|${target.proposalId}|${target.revision}`;

export type CopyOutcome =
  | { kind: "saved"; teamId: string; copy: "created" | "existing" }
  /** The copy was made before and deleted: a new one needs the requester's confirmation. */
  | { kind: "deleted-before"; confirmation: string }
  | { kind: "library-full" }
  /** The proposal changed since it was read: read it again before deciding. */
  | { kind: "stale-revision" }
  /** Withdrawn, hidden, blocked or no longer this account's to read. */
  | { kind: "unavailable" }
  /** Cloud teams were restored, or the account's generation moved: read again. */
  | { kind: "generation-changed" }
  /**
   * The server may have made the copy. Repeating is safe: it cannot make a
   * second one. `refused`: a retry was refused in transport (F44-1).
   */
  | { kind: "uncertain"; refused?: string }
  | { kind: "session"; status: number }
  | { kind: "refused"; code: string };

export type MarkerOutcome =
  | { kind: "marked" }
  | { kind: "uncertain"; refused?: string }
  | { kind: "session"; status: number }
  | { kind: "refused"; code: string };

const ackSchema = z.object({
  generation: z.uuid(),
  commandId: z.string(),
  copy: z.enum(["created", "existing"]),
  teams: z
    .array(z.object({ teamId: z.uuid(), revision: z.number().int().min(1) }))
    .length(1),
});
const confirmationSchema = z.object({
  error: z.literal("copy-confirmation"),
  confirmation: z.string().regex(/^[a-f0-9]{64}$/),
});
const markerAckSchema = z.object({
  kind: z.literal("save"),
  commandId: z.string(),
  proposalId: z.uuid(),
  savedRevision: z.number().int().nullable(),
});

const errorOf = (payload: unknown) =>
  payload && typeof payload === "object" && "error" in payload
    ? String((payload as { error: unknown }).error)
    : "unavailable";

type Fetch = typeof fetch;

/** The held save for this revision, or a new one bound to the reader's generation. */
export function holdSave(
  work: SaveWork,
  target: SaveTarget,
  confirmation?: string,
  /** A new decision: never reuse a held command, which may answer for a copy since deleted (R2 F42-6). */
  fresh = false,
): HeldSave {
  const slot = saveSlot(target);
  const found = work.saves.get(slot);
  // A held command counts only for the same account and generation; a
  // confirmation is a new decision, so it is a new command.
  if (
    !fresh &&
    found &&
    found.target.account === target.account &&
    found.target.generation === target.generation &&
    (confirmation === undefined ||
      (found.copy.operation.kind === "import-proposal" &&
        found.copy.operation.confirmation === confirmation))
  )
    return found;
  const held: HeldSave = {
    target,
    copy: {
      generation: target.generation,
      commandId: newStrategyCommandId(),
      operation: {
        kind: "import-proposal",
        requestId: target.requestId,
        proposalId: target.proposalId,
        revision: target.revision,
        ...(confirmation ? { confirmation } : {}),
      },
    },
  };
  work.saves.set(slot, held);
  return held;
}

/** Sends the held copy command. A known refusal drops it; an unknown outcome keeps it for an exact retry. */
export async function sendCopy(
  work: SaveWork,
  held: HeldSave,
  fetcher: Fetch = fetch,
): Promise<CopyOutcome> {
  if (held.saved) return { kind: "saved", ...held.saved };
  const drop = () => {
    if (work.saves.get(saveSlot(held.target)) === held)
      work.saves.delete(saveSlot(held.target));
  };
  const replay = !!held.copySent;
  held.copySent = true;
  let response: Response;
  try {
    response = await fetcher("/api/teams", {
      method: "POST",
      cache: "no-store",
      headers: {
        [accountHeader]: held.target.account,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(held.copy),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { kind: "uncertain" };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const ack = ackSchema.safeParse(payload);
    if (
      !ack.success ||
      ack.data.commandId !== held.copy.commandId ||
      ack.data.generation !== held.copy.generation
    )
      return { kind: "uncertain" };
    held.saved = { teamId: ack.data.teams[0].teamId, copy: ack.data.copy };
    return { kind: "saved", ...held.saved };
  }
  if (response.status >= 500) return { kind: "uncertain" };
  // Not the service's answer. Only the edge rate limit proves a first attempt
  // never ran (F44-3); anything else, or a refused retry, leaves it held.
  const failure = readCommandFailure(payload, response.status);
  if (failure.transport) {
    if (replay) return { kind: "uncertain", refused: failure.code };
    if (!edgeRefusal(failure)) return { kind: "uncertain" };
    drop();
    return { kind: "refused", code: failure.code };
  }
  // From here on the server answered for this exact command: a refusal is
  // definitive (a committed copy would have been replayed from its receipt).
  drop();
  const code = errorOf(payload);
  if (response.status === 401 || response.status === 403)
    return { kind: "session", status: response.status };
  if (code === "copy-confirmation") {
    const parsed = confirmationSchema.safeParse(payload);
    return parsed.success
      ? { kind: "deleted-before", confirmation: parsed.data.confirmation }
      : { kind: "refused", code };
  }
  if (code === "team-capacity") return { kind: "library-full" };
  if (code === "proposal-conflict") return { kind: "stale-revision" };
  if (code === "proposal-unavailable") return { kind: "unavailable" };
  if (code === "stale-generation") return { kind: "generation-changed" };
  return { kind: "refused", code };
}

/**
 * Sends the saved marker for the revision that was copied, after the copy is
 * confirmed. It never runs before, so the marker can never name a revision that
 * was not copied, and a marker that fails leaves the copy as it is.
 */
export async function sendMarker(
  work: SaveWork,
  held: HeldSave,
  fetcher: Fetch = fetch,
): Promise<MarkerOutcome> {
  if (!held.saved) throw new Error("A saved marker follows a confirmed copy.");
  // A marker identity is kept only while its outcome is unknown.
  const replay = !!held.marker;
  held.marker ??= { commandId: newStrategyCommandId() };
  const { target } = held;
  let response: Response;
  try {
    response = await fetcher(
      `/api/strategy-requests/${encodeURIComponent(target.requestId)}/moderation`,
      {
        method: "POST",
        cache: "no-store",
        headers: {
          [accountHeader]: target.account,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "command",
          command: {
            generation: target.generation,
            commandId: held.marker.commandId,
            operation: {
              kind: "save",
              requestId: target.requestId,
              proposalId: target.proposalId,
              revision: target.revision,
            },
          },
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
  } catch {
    return { kind: "uncertain" };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const ack = markerAckSchema.safeParse(payload);
    if (!ack.success || ack.data.commandId !== held.marker.commandId)
      return { kind: "uncertain" };
    if (work.saves.get(saveSlot(target)) === held)
      work.saves.delete(saveSlot(target));
    return { kind: "marked" };
  }
  if (response.status >= 500) return { kind: "uncertain" };
  const failure = readCommandFailure(payload, response.status);
  if (failure.transport && replay)
    return { kind: "uncertain", refused: failure.code };
  if (failure.transport && !edgeRefusal(failure)) return { kind: "uncertain" };
  if (failure.transport) {
    held.marker = undefined;
    return { kind: "refused", code: failure.code };
  }
  const code = errorOf(payload);
  // A refused marker is final for this identity; a later repair is a new one.
  held.marker = undefined;
  if (response.status === 401 || response.status === 403)
    return { kind: "session", status: response.status };
  return { kind: "refused", code };
}

/** What one save came to: the copy's outcome and, after a confirmed copy, the marker's. */
export type SaveResult = {
  copy: CopyOutcome;
  marker?: MarkerOutcome;
  /**
   * The work this result belongs to was retired before it settled: its account
   * was cleared (sign-out, switch, expiry) or a reader moved to another recovery
   * generation. Nothing is started, shown, remembered or expired for it.
   */
  retired?: true;
  /**
   * The store a current result settled in. Its owner asks `resultCurrent`
   * again before publishing it and before acting on a receipt already shown:
   * the reads a settlement starts can themselves observe a new generation.
   */
  store?: SaveStore;
  /**
   * The attempt this result came from, in `store`. An action derived from the
   * result (Try again, a recreation confirmation, Mark as saved) is bound to
   * both: once either is gone it sends nothing (integration review F42-7).
   */
  attempt?: HeldSave;
};

/** One account's save work in one recovery generation: held commands and runs still on their way. */
export type SaveStore = SaveWork & {
  running: Map<string, Promise<SaveResult>>;
};

/**
 * Generation authority for saves is the account's one shared authority
 * (`generation.ts`, P9a F41-6): only a read's own answer establishes it, a
 * cached copy never does, and an older read cannot roll it back. Save work is
 * registered in `generationScoped`, so any observation of another generation
 * (overview, proposals or contributors), or of overlapping reads that disagree,
 * removes it. A pinned target never establishes anything here.
 */
const inForce = (client: QueryClient, target: SaveTarget) =>
  generationInForce(client, target.account, target.generation);

/**
 * The save work of one account in the generation in force, in that account's
 * private query cache, the way P9a keeps its seen markers. A target in any
 * other generation, or while none is in force, gets no store: it can neither
 * create one nor retire another generation's work.
 */
export function saveStore(
  client: QueryClient,
  target: SaveTarget,
): SaveStore | null {
  if (!inForce(client, target)) return null;
  const key = strategySaveKey(target.account, target.generation);
  const found = client.getQueryData<SaveStore>(key);
  if (found) return found;
  const store: SaveStore = { saves: new Map(), running: new Map() };
  client.setQueryDefaults(key, { gcTime: Infinity });
  client.setQueryData(key, store);
  return store;
}

/** Still the generation in force, and still this store (so still this session): checked before and after every command. */
const current = (client: QueryClient, target: SaveTarget, store: SaveStore) =>
  inForce(client, target) &&
  client.getQueryData(strategySaveKey(target.account, target.generation)) ===
    store;

/**
 * Whether a result still speaks for the current session and generation: the
 * generation it settled in is still in force, and its store is still the
 * account's (so no sign-out, switch or change of generation came between). A
 * result that was never current, or settled without a store, does not.
 */
export function resultCurrent(
  client: QueryClient,
  target: SaveTarget,
  result: SaveResult,
) {
  return (
    !result.retired && !!result.store && current(client, target, result.store)
  );
}

/** A save of this revision still running in the generation in force, so a reader opened again can join it. */
export function runningSave(client: QueryClient, target: SaveTarget) {
  if (!inForce(client, target)) return undefined;
  return client
    .getQueryData<SaveStore>(strategySaveKey(target.account, target.generation))
    ?.running.get(saveSlot(target));
}

function track(
  store: SaveStore,
  slot: string,
  work: () => Promise<SaveResult>,
): Promise<SaveResult> {
  const run = work().finally(() => {
    if (store.running.get(slot) === run) store.running.delete(slot);
  });
  store.running.set(slot, run);
  return run;
}

/**
 * Copies, then marks. One run per revision at a time in a store: a second
 * request while one is running joins it. Before each further command the run
 * checks that its store is still the current one and that it still holds the
 * attempt; retired work may finish a request already on its way, but never
 * starts the marker, and `onSaved` (cache refresh) runs only for current work.
 */
export function runSave(
  client: QueryClient,
  target: SaveTarget,
  options: {
    /**
     * What the requester asked for (R2 F42-6). `save`: a new decision, so a new
     * command that the server answers from the current copy state (the live
     * copy, or a confirmation if it was deleted). `confirm`: a new decision
     * carrying a recreation confirmation. `retry`: the same decision again
     * after an unknown outcome, so the exact held command.
     */
    intent?: "save" | "confirm" | "retry";
    confirmation?: string;
    /** For `retry` and `confirm`: the result they answer. Required: without it, or once its store or attempt is gone, nothing is sent. */
    from?: SaveResult;
    fetcher?: Fetch;
    /** The refresh a confirmed save starts. Awaited, and ownership is checked again after it (F42-8). */
    onSaved?: () => unknown;
  } = {},
): Promise<SaveResult> {
  const store = saveStore(client, target);
  // A dialog pinned to a generation a reader has since moved past: nothing is
  // sent; the requester reads again and decides in the current generation.
  if (!store) return Promise.resolve({ copy: { kind: "generation-changed" } });
  const slot = saveSlot(target);
  const intent = options.intent ?? "save";
  // A retry is the original attempt or nothing; a confirmation answers a
  // result of this store. A store found again for the same generation (after
  // ambiguity, or a new session) is a different one, and never mints a
  // replacement command for an attempt it does not hold (F42-7).
  const origin = options.from;
  if (
    intent !== "save" &&
    (!origin?.store ||
      origin.store !== store ||
      (intent === "retry" &&
        (!origin.attempt || store.saves.get(slot) !== origin.attempt)))
  )
    return Promise.resolve({ copy: { kind: "uncertain" }, retired: true });
  const running = store.running.get(slot);
  if (running) return running;
  return track(store, slot, async () => {
    const held =
      intent === "retry" && origin?.attempt
        ? origin.attempt
        : holdSave(store, target, options.confirmation, true);
    const owned = () =>
      current(client, target, store) && store.saves.get(slot) === held;
    const copy = await sendCopy(store, held, options.fetcher);
    if (!current(client, target, store)) return { copy, retired: true };
    if (copy.kind !== "saved") return { copy, store, attempt: held };
    if (!owned()) return { copy, retired: true };
    const marker = await sendMarker(store, held, options.fetcher);
    if (!current(client, target, store)) return { copy, marker, retired: true };
    // The refresh's own reads may observe a new generation: published only
    // once they are answered, and only if this work still owns the account.
    await options.onSaved?.();
    if (!current(client, target, store)) return { copy, marker, retired: true };
    return { copy, marker, store, attempt: held };
  });
}

/**
 * "Mark as saved": sends the saved marker again for a copy this store
 * confirmed. It never sends a copy: with no confirmed copy held here (the work
 * was retired), it sends nothing and reports the work as retired.
 */
export function markSave(
  client: QueryClient,
  target: SaveTarget,
  options: {
    /** The receipt being repaired. Required: its store and attempt must still be the account's (F42-7). */
    from?: SaveResult;
    fetcher?: Fetch;
    onSaved?: () => unknown;
  } = {},
): Promise<SaveResult> {
  const slot = saveSlot(target);
  const store = inForce(client, target)
    ? client.getQueryData<SaveStore>(
        strategySaveKey(target.account, target.generation),
      )
    : undefined;
  const held = store?.saves.get(slot);
  if (
    !store ||
    !held?.saved ||
    options.from?.store !== store ||
    options.from.attempt !== held
  )
    return Promise.resolve({ copy: { kind: "uncertain" }, retired: true });
  const running = store.running.get(slot);
  if (running) return running;
  const saved = held.saved;
  return track(store, slot, async () => {
    const marker = await sendMarker(store, held, options.fetcher);
    const copy: CopyOutcome = { kind: "saved", ...saved };
    if (!current(client, target, store)) return { copy, marker, retired: true };
    await options.onSaved?.();
    if (!current(client, target, store)) return { copy, marker, retired: true };
    return { copy, marker, store, attempt: held };
  });
}
