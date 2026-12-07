import type { z } from "zod";
import { accountHeader } from "../collection/cloud-model.ts";
import {
  createResponseSchema,
  overviewSchema,
  previewResponseSchema,
  revokeResponseSchema,
  shareErrorFallback,
  shareErrorMessages,
  type ShareOverview,
  type TeamShareRequest,
} from "./api.ts";
import type { ShareExpiry } from "./format.ts";

export class ShareRequestError extends Error {
  /** The server may have committed the command even though no confirmation arrived. */
  readonly uncertain: boolean;
  /** A repeat of the held command was refused after an earlier attempt of it had an unknown outcome. */
  readonly reconcile: boolean;
  readonly code: string;
  readonly status: number;
  constructor(
    code: string,
    status: number,
    uncertain = false,
    reconcile = false,
  ) {
    super(shareErrorMessages[code] ?? shareErrorFallback);
    this.code = code;
    this.status = status;
    this.uncertain = uncertain;
    this.reconcile = reconcile;
  }
}

/**
 * Server errors that prove a first attempt was refused before anything was stored: the feature is off,
 * or a precondition check threw inside the aborted transaction. Any other 5xx, a non-JSON gateway reply
 * or a dropped connection leaves the outcome unknown. `team-share-key-mismatch` is deliberately absent:
 * the server returns it when a receipt for the command already exists, so it proves nothing about absence.
 */
const refusedBeforeCommit = new Set([
  "team-sharing-unavailable",
  "team-share-unavailable",
  "unsupported-isolation",
  "receipt-integrity",
]);

export const outcomeUncertain = (
  mutating: boolean,
  status: number,
  code: string,
) => mutating && status >= 500 && !refusedBeforeCommit.has(code);

async function call<T extends z.ZodType>(
  account: string,
  schema: T,
  body: TeamShareRequest | null,
  signal?: AbortSignal,
  mutating = false,
): Promise<z.infer<T>> {
  let response: Response;
  try {
    response = await fetch("/api/team-shares", {
      method: body ? "POST" : "GET",
      cache: "no-store",
      headers: {
        [accountHeader]: account,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any([
        ...(signal ? [signal] : []),
        AbortSignal.timeout(20_000),
      ]),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    // No response arrived: a write may or may not have landed.
    throw new ShareRequestError("network", 0, mutating);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const code =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : "unavailable";
    // A 5xx on a write is uncertain unless the code proves the command was refused.
    throw new ShareRequestError(
      code,
      response.status,
      outcomeUncertain(mutating, response.status, code),
    );
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success)
    throw new ShareRequestError("unavailable", 502, mutating);
  return parsed.data;
}

export const fetchShareOverview = (
  account: string,
  signal?: AbortSignal,
): Promise<ShareOverview> => call(account, overviewSchema, null, signal);

export const fetchCloudPreview = (
  account: string,
  input: { teamId: string; revision: number; expiration: ShareExpiry },
  signal?: AbortSignal,
) =>
  call(account, previewResponseSchema, { action: "preview", ...input }, signal);

export type CreateCommand = Extract<
  TeamShareRequest,
  { action: "command" }
>["command"];

export const sendCreate = (account: string, command: CreateCommand) =>
  call(
    account,
    createResponseSchema,
    { action: "command", command },
    undefined,
    true,
  );

export const sendRevoke = (account: string, command: CreateCommand) =>
  call(
    account,
    revokeResponseSchema,
    { action: "command", command },
    undefined,
    true,
  );

export const shareLinksKey = (account: string) =>
  ["team-share-links", account] as const;

export type HeldCommand = {
  command: CreateCommand;
  /** An earlier attempt of this command ended with an unknown outcome. */
  unresolved: boolean;
};

/**
 * Sends a create command, keeping the same command (and ID) in `slot` for as long as its outcome is unknown,
 * so a repeat can only replay it and never publish a second link. The command is dropped only after a
 * confirmed result or, for a command never left unresolved, a definitive refusal. Once an attempt has been
 * unresolved, a later refusal cannot show that the first one did not commit: it is raised as `reconcile`
 * so the player checks Published links instead of starting over.
 */
export async function submitCommand<T>(
  slot: { current: HeldCommand | null },
  build: () => Promise<CreateCommand | null>,
  send: (command: CreateCommand) => Promise<T>,
): Promise<{ sent: false } | { sent: true; result: T }> {
  let held = slot.current;
  if (!held) {
    const command = await build();
    if (!command) return { sent: false };
    held = slot.current = { command, unresolved: false };
  }
  try {
    const result = await send(held.command);
    slot.current = null;
    return { sent: true, result };
  } catch (error) {
    if (!(error instanceof ShareRequestError)) {
      slot.current = null;
      throw error;
    }
    // A coded answer from the server, as opposed to a dropped connection or an unreadable gateway reply.
    const answered =
      error.status > 0 &&
      !["network", "unavailable", "unexpected"].includes(error.code);
    if (held.unresolved && answered) {
      slot.current = { command: held.command, unresolved: true };
      throw new ShareRequestError(error.code, error.status, true, true);
    }
    if (error.uncertain) {
      slot.current = { command: held.command, unresolved: true };
      throw error;
    }
    slot.current = null;
    throw error;
  }
}
