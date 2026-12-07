import type { z } from "zod";
import type { shareExpirySchema } from "./commands.ts";

export type ShareExpiry = z.infer<typeof shareExpirySchema>;

export const expiryChoices: { value: ShareExpiry; label: string }[] = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "never", label: "Never" },
];

export const expiryLabel = (value: ShareExpiry) =>
  expiryChoices.find((choice) => choice.value === value)!.label;

export function shortDate(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "Expires 6 Jan 2027", or "No expiry" for a link that stays open until it is revoked. */
export const expiryLine = (expiresAt: string | null) =>
  expiresAt ? `Expires ${shortDate(expiresAt)}` : "No expiry";

/** The date a link chosen now would close, for the "Lasts" hint. */
export function closesOn(expiry: ShareExpiry, now = new Date()) {
  if (expiry === "never") return null;
  const date = new Date(now);
  date.setDate(date.getDate() + Number(expiry));
  return shortDate(date);
}
