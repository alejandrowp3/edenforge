// Argument validation for the operator takedown, kept free of server-only
// imports so it can be unit tested without a database.
export type TakedownAction = "close" | "delete";

const requestIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** One explicit request id (UUIDv7, lowercase) and one explicit action; nothing else. */
export function parseTakedownTarget(
  requestId: unknown,
  action: unknown,
): { requestId: string; action: TakedownAction } {
  if (typeof requestId !== "string" || !requestIdPattern.test(requestId))
    throw new Error("invalid-request-id");
  if (action !== "close" && action !== "delete")
    throw new Error("invalid-action");
  return { requestId, action };
}
