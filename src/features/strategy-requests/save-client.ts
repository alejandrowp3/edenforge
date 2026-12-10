import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { accountHeader } from "../collection/cloud-model.ts";
import type { TeamCommand } from "../team-builder/cloud-contract.ts";
import { newStrategyCommandId } from "./api.ts";
import { strategySaveAuthorityKey, strategySaveKey } from "./keys.ts";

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
  /** The server may have made the copy. Repeating is safe: it cannot make a second one. */
  | { kind: "uncertain" }
  | { kind: "session"; status: number }
  | { kind: "refused"; code: string };

export type MarkerOutcome =
  | { kind: "marked" }
  | { kind: "uncertain" }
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
};

/** One account's save work in one recovery generation: held commands and runs still on their way. */
export type SaveStore = SaveWork & {
  running: Map<string, Promise<SaveResult>>;
};

/**
 * Generation authority for saves (R2 F42-5), kept apart from where the work is
 * stored. Only a reader's fresh, single-generation read of the proposals
 * establishes it (`observeSaveGeneration`); a target, however it was pinned,
 * never does. It lives in the account's private query cache, so the account
 * lifecycle (`clearStrategyAccount`) drops it with the work.
 *
 * NOTE for P9a F41-6: this is the save side of the account's observed
 * generation. When P9a gets a shared generation authority, saves should read
 * it instead of keeping their own.
 */
type SaveAuthority = { generation: string };

/** A reader observed the account in `generation`: it becomes the only one saves may act in; every other generation's work is retired. */
export function observeSaveGeneration(
  client: QueryClient,
  account: string,
  generation: string,
) {
  const key = strategySaveAuthorityKey(account);
  if (client.getQueryData<SaveAuthority>(key)?.generation !== generation) {
    client.setQueryDefaults(key, { gcTime: Infinity });
    client.setQueryData<SaveAuthority>(key, { generation });
  }
  client.removeQueries({
    queryKey: strategySaveKey(account, generation).slice(0, 3),
    predicate: (query) => query.queryKey[3] !== generation,
  });
}

const authoritative = (client: QueryClient, target: SaveTarget) =>
  client.getQueryData<SaveAuthority>(strategySaveAuthorityKey(target.account))
    ?.generation === target.generation;

/**
 * The save work of one account in the generation a reader last observed, in
 * that account's private query cache, the way P9a keeps its seen markers. A
 * target in any other generation gets no store: it can neither create one nor
 * retire another generation's work.
 */
export function saveStore(
  client: QueryClient,
  target: SaveTarget,
): SaveStore | null {
  if (!authoritative(client, target)) return null;
  const key = strategySaveKey(target.account, target.generation);
  const found = client.getQueryData<SaveStore>(key);
  if (found) return found;
  const store: SaveStore = { saves: new Map(), running: new Map() };
  client.setQueryDefaults(key, { gcTime: Infinity });
  client.setQueryData(key, store);
  return store;
}

/** Still the observed generation, and still this store: checked before and after every command. */
const current = (client: QueryClient, target: SaveTarget, store: SaveStore) =>
  authoritative(client, target) &&
  client.getQueryData(strategySaveKey(target.account, target.generation)) ===
    store;

/** A save of this revision still running in the observed generation, so a reader opened again can join it. */
export function runningSave(client: QueryClient, target: SaveTarget) {
  if (!authoritative(client, target)) return undefined;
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
    fetcher?: Fetch;
    onSaved?: () => void;
  } = {},
): Promise<SaveResult> {
  const store = saveStore(client, target);
  // A dialog pinned to a generation a reader has since moved past: nothing is
  // sent; the requester reads again and decides in the current generation.
  if (!store) return Promise.resolve({ copy: { kind: "generation-changed" } });
  const slot = saveSlot(target);
  const running = store.running.get(slot);
  if (running) return running;
  const intent = options.intent ?? "save";
  return track(store, slot, async () => {
    const held = holdSave(
      store,
      target,
      options.confirmation,
      intent !== "retry",
    );
    const owned = () =>
      current(client, target, store) && store.saves.get(slot) === held;
    const copy = await sendCopy(store, held, options.fetcher);
    if (!current(client, target, store)) return { copy, retired: true };
    if (copy.kind !== "saved") return { copy };
    if (!owned()) return { copy, retired: true };
    const marker = await sendMarker(store, held, options.fetcher);
    if (!current(client, target, store)) return { copy, marker, retired: true };
    options.onSaved?.();
    return { copy, marker };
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
  options: { fetcher?: Fetch; onSaved?: () => void } = {},
): Promise<SaveResult> {
  const slot = saveSlot(target);
  const store = authoritative(client, target)
    ? client.getQueryData<SaveStore>(
        strategySaveKey(target.account, target.generation),
      )
    : undefined;
  const held = store?.saves.get(slot);
  if (!store || !held?.saved)
    return Promise.resolve({ copy: { kind: "uncertain" }, retired: true });
  const running = store.running.get(slot);
  if (running) return running;
  const saved = held.saved;
  return track(store, slot, async () => {
    const marker = await sendMarker(store, held, options.fetcher);
    const copy: CopyOutcome = { kind: "saved", ...saved };
    if (!current(client, target, store)) return { copy, marker, retired: true };
    options.onSaved?.();
    return { copy, marker };
  });
}
