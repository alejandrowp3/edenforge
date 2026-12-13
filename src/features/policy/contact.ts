import { z } from "zod";

/** The public issue tracker: the channel the operations documents already name for requests to the owner. */
export const issueTracker = "https://github.com/alejandrowp3/edenforge/issues";

/**
 * The owner's contact address, once the owner has set one. There is deliberately no default: until
 * `EDENFORGE_CONTACT_EMAIL` holds a valid address the pages offer the issue tracker only and print no address.
 */
export function contactEmail(
  value: string | undefined = process.env.EDENFORGE_CONTACT_EMAIL,
): string | null {
  const parsed = z.email().max(254).safeParse(value?.trim());
  return parsed.success ? parsed.data : null;
}

export const reportKinds = ["collection", "team", "request"] as const;
export type ReportKind = (typeof reportKinds)[number];

const linkToken = /^#[sr]=([A-Za-z0-9_-]{32})$/;
const reference = /^#ref=(collection|team|request)-([a-f0-9]{64})$/;

/** The public page a path belongs to, or null anywhere else. */
export function reportKind(pathname: string): ReportKind | null {
  return pathname === "/s"
    ? "collection"
    : pathname === "/t"
      ? "team"
      : pathname === "/r"
        ? "request"
        : null;
}

/** The link token in a shared page's fragment. Guest snapshot links carry data instead and have none. */
export function linkTokenOf(hash: string): string | null {
  return linkToken.exec(hash)?.[1] ?? null;
}

/**
 * A report reference is the SHA-256 of the link token: enough for the owner to find the link, useless for
 * opening it. It is computed in the browser, so the token itself never leaves the reader's device.
 */
export async function reportReference(
  kind: ReportKind,
  token: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${kind}-${hex}`;
}

export function readReference(hash: string): string | null {
  const match = reference.exec(hash);
  return match ? `${match[1]}-${match[2]}` : null;
}
