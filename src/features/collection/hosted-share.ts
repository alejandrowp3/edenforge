import { z } from "zod";

export const hostedPrefix = "#s=";
export const shareToken = /^[A-Za-z0-9_-]{32}$/;
const privacySchema = z.strictObject({
  stellar: z.boolean(),
  rarity: z.boolean(),
  points: z.boolean(),
});
export type SharePrivacy = z.infer<typeof privacySchema>;
export const expirationSchema = z.enum(["7", "30", "never"]);
const selection = {
  revision: z.number().int().min(0).max(2147483647),
  privacy: privacySchema,
};
export const shareAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("preview"), ...selection }),
  z.strictObject({
    action: z.literal("create"),
    ...selection,
    expiration: expirationSchema,
  }),
  z.strictObject({ action: z.literal("revoke"), id: z.uuid() }),
]);
export type ShareAction = z.infer<typeof shareAction>;
export const unavailableShare =
  "This shared collection is unavailable. The link may be invalid, expired or revoked.";
export type ShareLink = {
  id: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  status: "Active" | "Expired" | "Revoked";
};
