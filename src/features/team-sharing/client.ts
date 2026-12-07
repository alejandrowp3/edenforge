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
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number, uncertain = false) {
    super(shareErrorMessages[code] ?? shareErrorFallback);
    this.code = code;
    this.status = status;
    this.uncertain = uncertain;
  }
}

/**
 * Server errors that prove the command was refused and rolled back before anything was stored:
 * the feature is off, or a precondition check threw inside the aborted transaction.
 * Any other 5xx, a non-JSON gateway reply or a dropped connection leaves the outcome unknown.
 */
const refusedBeforeCommit = new Set([
  "team-sharing-unavailable",
  "team-share-unavailable",
  "unsupported-isolation",
  "receipt-integrity",
  "team-share-key-mismatch",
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

/**
 * Sends a create command, keeping the same command (and ID) in `slot` for as long as its outcome is unknown,
 * so a repeat can only replay it and never publish a second link. The command is dropped only after a
 * confirmed result or a definitive refusal.
 */
export async function submitCommand<T>(
  slot: { current: CreateCommand | null },
  build: () => Promise<CreateCommand | null>,
  send: (command: CreateCommand) => Promise<T>,
): Promise<{ sent: false } | { sent: true; result: T }> {
  let command = slot.current;
  if (!command) {
    command = await build();
    if (!command) return { sent: false };
    slot.current = command;
  }
  try {
    const result = await send(command);
    slot.current = null;
    return { sent: true, result };
  } catch (error) {
    if (!(error instanceof ShareRequestError && error.uncertain))
      slot.current = null;
    throw error;
  }
}
