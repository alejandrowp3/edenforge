import { z } from "zod";
import { shareExpirySchema, teamShareCommandSchema } from "./commands.ts";
import { publicTeamSchema } from "./projection.ts";

// Wire contract between the sharing UI and /api/team-shares. Both sides parse with these schemas.

/** Largest request: a Guest projection at its ceiling plus the command envelope. */
export const maxTeamShareRequestBytes = 98_304;
export const shareTokenPattern = /^[A-Za-z0-9_-]{32}$/;
export const teamShareFragment = "#s=";

export const teamShareRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("preview"),
    teamId: z.uuid(),
    revision: z.number().int().min(1).max(2_147_483_647),
    expiration: shareExpirySchema,
  }),
  z.strictObject({
    action: z.literal("command"),
    command: teamShareCommandSchema,
  }),
]);
export type TeamShareRequest = z.input<typeof teamShareRequestSchema>;

export const previewResponseSchema = z.strictObject({
  generation: z.uuid(),
  projection: publicTeamSchema,
  review: z.string(),
});
export const createResponseSchema = z.strictObject({
  generation: z.uuid(),
  commandId: z.uuidv7(),
  shareId: z.uuid(),
  token: z.string().regex(shareTokenPattern),
});
export const revokeResponseSchema = z.strictObject({
  generation: z.uuid(),
  commandId: z.uuidv7(),
  shareId: z.uuid().optional(),
  revoked: z.literal(true),
});
export const linkStatusSchema = z.enum(["active", "expired", "revoked"]);
export const overviewSchema = z.strictObject({
  generation: z.uuid(),
  activeLimit: z.number().int().positive(),
  links: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      createdAt: z.iso.datetime(),
      expiresAt: z.iso.datetime().nullable(),
      revokedAt: z.iso.datetime().nullable(),
      status: linkStatusSchema,
    }),
  ),
});
export type ShareOverview = z.infer<typeof overviewSchema>;
export type ShareLinkItem = ShareOverview["links"][number];

export const resolvedTeamSchema = z.strictObject({
  projection: publicTeamSchema,
  expiresAt: z.string().nullable(),
});
export type ResolvedTeam = z.infer<typeof resolvedTeamSchema>;

/** The token inside `#s=<token>`, or null for anything that is not a well-formed team link fragment. */
export function readShareToken(hash: string): string | null {
  if (!hash.startsWith(teamShareFragment)) return null;
  const token = hash.slice(teamShareFragment.length);
  return shareTokenPattern.test(token) ? token : null;
}

export function teamShareUrl(origin: string, token: string) {
  return `${origin}/t${teamShareFragment}${token}`;
}

export function newShareCommandId() {
  const timestamp = Date.now().toString(16).padStart(12, "0");
  return (
    timestamp.slice(0, 8) +
    "-" +
    timestamp.slice(8) +
    "-7" +
    crypto.randomUUID().slice(15)
  );
}

/** Plain-language wording for every failure code the routes can return. */
export const shareErrorMessages: Record<string, string> = {
  "active-capacity":
    "You have 12 active links. Revoke one in Published links before publishing another.",
  "retained-capacity":
    "You have 64 saved links. Revoke or wait for one to end, then try again.",
  "receipt-capacity":
    "Publishing is paused for now because of recent activity. Try again later.",
  "projection-size":
    "This team is too large to publish. Shorten the strategy or notes and try again.",
  "projection-invalid-encoding":
    "This team contains text that can't be published. Edit it and try again.",
  "stale-team": "This team changed. Review the updated preview, then confirm.",
  "stale-review":
    "This team changed. Review the updated preview, then confirm.",
  "stale-generation":
    "EdenForge was restored from a backup. Review the preview, then confirm.",
  "session-expired": "Your session expired. Sign in again to continue.",
  "account-changed":
    "The signed-in account changed. Close this panel and review again.",
  "command-outside-window":
    "This attempt is too old to repeat. Review the preview and confirm again.",
  "share-unavailable": "That link is no longer active.",
  "team-share-unavailable": "Sharing isn't available right now.",
  "team-sharing-unavailable": "Sharing isn't available right now.",
  forbidden: "This request was blocked. Reload the page and try again.",
};
export const shareErrorFallback =
  "Sharing isn't available right now. Try again in a moment.";
