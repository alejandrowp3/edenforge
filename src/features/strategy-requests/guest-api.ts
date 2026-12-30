import { z } from "zod";
import { contributorCommandSchema } from "./contributor-api.ts";

// Wire contract of a team sent without an account (docs/strategy-requests-anonymous-ideas.md). The command, its answer
// and the list of teams are the contributor ones: a guest is a contributor whose identity is a secret of this browser.

/** 24 random bytes. It only travels in a request body, never in a path, a query string or a log. */
export const guestSecretPattern = /^[A-Za-z0-9_-]{32}$/;
/** The database refuses a guest team above 16 KB; this leaves room for the command around it. */
export const maxGuestRequestBytes = 24 * 1024;

/**
 * The database measures a guest team as it stores it, with a space after every comma and colon. This is measured
 * without them, so it stops a little short of those 16 KB.
 */
const maxGuestContentBytes = 15 * 1024;
export const fitsGuest = (content: unknown) =>
  new TextEncoder().encode(JSON.stringify(content)).byteLength <=
  maxGuestContentBytes;

const secret = z.string().regex(guestSecretPattern);
export const guestCommandRequestSchema = z.strictObject({
  secret,
  command: contributorCommandSchema,
});
export const guestTeamsRequestSchema = z.strictObject({ secret });

/** `Guest 4F2A`, from the digest of the secret. The server writes it; nobody types it. */
export const guestAlias = (digest: string) =>
  `Guest ${digest.slice(0, 4).toUpperCase()}`;

/**
 * Addresses are what a spammer wants to leave behind, so a guest's text cannot hold one. It is shown as plain text
 * either way, never as a link; this only has to catch what a reader could copy.
 */
export function hasLink(text: string) {
  // Full-width letters and characters nobody sees would otherwise hide one.
  const plain = text
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
    // A browser reads the full stop of Japanese and Chinese as a dot in an address.
    .replaceAll("。", ".");
  return (
    /[a-z]:\/\/|\/\/[a-z0-9-]+\.[a-z]|\bwww\.|[a-z0-9-]\.(?:com|net|org|io|co|gg|me|ru|uk|xyz|app|dev|ly|tv|info|link|shop|site|cc)\b|\b\d{1,3}(?:\.\d{1,3}){3}\b/i.test(
      plain,
    ) ||
    // Any other name with a path after it. An ending is written small: "Atk.Up/Def.Up" is not an address.
    /[A-Za-z0-9-]\.[a-z]{2,}\/\S/.test(plain)
  );
}

/** What only a signed-in player may send: videos, combat guidance and links, wherever in the content they are. */
export function beyondGuest(content: unknown): boolean {
  if (typeof content === "string") return hasLink(content);
  if (Array.isArray(content)) return content.some(beyondGuest);
  if (!content || typeof content !== "object") return false;
  return Object.entries(content).some(
    ([key, value]) =>
      key === "videos" || key === "guidance" || beyondGuest(value),
  );
}
