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
    // A 5xx on a write means the outcome is unknown, except when the service says it never started.
    throw new ShareRequestError(
      code,
      response.status,
      mutating &&
        response.status >= 500 &&
        !["team-sharing-unavailable", "team-share-unavailable"].includes(code)
        ? true
        : false,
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
