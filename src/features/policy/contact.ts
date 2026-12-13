import { z } from "zod";
import { hostedPrefix, shareToken } from "../collection/hosted-share.ts";
import { readRequestToken } from "../strategy-requests/api.ts";
import { readShareToken } from "../team-sharing/api.ts";

/** The public issue tracker. Everything written there is public: bugs and suggestions only. */
export const issueTracker = "https://github.com/alejandrowp3/edenforge/issues";

/**
 * The owner's private contact address, once the owner has set one. There is deliberately no default: until
 * `EDENFORGE_CONTACT_EMAIL` holds a valid address the pages print no address and say no private channel exists.
 */
export function contactEmail(
  value: string | undefined = process.env.EDENFORGE_CONTACT_EMAIL,
): string | null {
  const parsed = z.email().max(254).safeParse(value?.trim());
  return parsed.success ? parsed.data : null;
}

export const reportKinds = ["collection", "team", "request"] as const;
export type ReportKind = (typeof reportKinds)[number];
export type ReportTarget = { kind: ReportKind; token: string; key: string };

/**
 * The hosted link a location points at, read with each feature's own fragment parser so the grammar cannot
 * drift from the pages themselves. Guest snapshot links carry data instead of a token and have no target.
 */
export function reportTarget(
  pathname: string,
  hash: string,
): ReportTarget | null {
  const kind: ReportKind | null =
    pathname === "/s"
      ? "collection"
      : pathname === "/t"
        ? "team"
        : pathname === "/r"
          ? "request"
          : null;
  if (!kind) return null;
  const token =
    kind === "team"
      ? readShareToken(hash)
      : kind === "request"
        ? readRequestToken(hash)
        : hash.startsWith(hostedPrefix) &&
            shareToken.test(hash.slice(hostedPrefix.length))
          ? hash.slice(hostedPrefix.length)
          : null;
  return token ? { kind, token, key: `${kind}:${token}` } : null;
}

/**
 * A report reference is the SHA-256 of the link token: enough for the owner to find the link, useless for
 * opening it. It is computed in the browser, so reporting sends the token nowhere.
 */
export async function reportReference(target: ReportTarget): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(target.token),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${target.kind}-${hex}`;
}

/** What the footer knows about one target. `key` ties the answer to the link it was computed for. */
export type ReferenceState =
  | { key: string; status: "ready"; reference: string }
  | { key: string; status: "failed" };

/**
 * Where the report link leads, or null while the reference for the current link is still being computed.
 * A reference computed for any other link is never used. While it is null the link has no address at all, so
 * a click, a modified click or "open in new tab" cannot lead to Contact without the reference it promises.
 */
export function reportHref(
  target: ReportTarget | null,
  state: ReferenceState | null,
): string | null {
  if (!target) return "/contact";
  if (state?.key !== target.key) return null;
  return state.status === "ready"
    ? `/contact#ref=${state.reference}`
    : `/contact#ref=${unavailableReference}`;
}

export const unavailableReference = "unavailable";
const reference = /^#ref=(collection|team|request)-([a-f0-9]{64})$/;

export type ReadReference =
  { status: "ready"; reference: string } | { status: "unavailable" } | null;

export function readReference(hash: string): ReadReference {
  if (hash === `#ref=${unavailableReference}`) return { status: "unavailable" };
  const match = reference.exec(hash);
  return match
    ? { status: "ready", reference: `${match[1]}-${match[2]}` }
    : null;
}
