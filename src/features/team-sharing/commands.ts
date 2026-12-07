import { z } from "zod";
import { publicTeamSchema } from "./projection.ts";

export const shareExpirySchema = z.enum(["7", "30", "never"]);
export const defaultShareExpiry = "30" as const;
const createGuest = z.strictObject({
  kind: z.literal("create-guest"),
  projection: publicTeamSchema,
  expiration: shareExpirySchema,
});
const createCloud = z.strictObject({
  kind: z.literal("create-cloud"),
  teamId: z.uuid(),
  revision: z.number().int().min(1).max(2_147_483_647),
  review: z.string().regex(/^[1-9][0-9]{0,4}\.[a-f0-9]{64}$/),
  expiration: shareExpirySchema,
});
const revoke = z.strictObject({ kind: z.literal("revoke"), shareId: z.uuid() });

export const teamShareCommandSchema = z.strictObject({
  generation: z.uuid(),
  commandId: z.uuidv7().transform((value) => value.toLowerCase()),
  operation: z.discriminatedUnion("kind", [createGuest, createCloud, revoke]),
});
export type TeamShareCommand = z.infer<typeof teamShareCommandSchema>;
export const shareCommandWindowMs = 7 * 24 * 60 * 60 * 1000;
export const shareCommandFutureMs = 60_000;
export function shareCommandExpiration(commandId: string) {
  const id = z.uuidv7().parse(commandId);
  const issued = Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
  return issued + shareCommandWindowMs;
}
export function shareCommandDeadline(commandId: string, databaseNowMs: number) {
  const id = z.uuidv7().parse(commandId);
  const issued = Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
  const expires = shareCommandExpiration(id);
  if (
    !Number.isFinite(databaseNowMs) ||
    issued > databaseNowMs + shareCommandFutureMs ||
    expires <= databaseNowMs
  )
    throw new Error("command-outside-window");
  return new Date(expires);
}
