import { strategyErrorFallback, strategyErrorMessages } from "../api.ts";

/**
 * Wording for a contributor. The shared table speaks to a requester ("your
 * collection snapshot", "open requests"), so the codes a contributor meets are
 * worded for them here; everything else falls back to the shared table.
 */
const contributor: Record<string, string> = {
  "snapshot-stale":
    "The requester updated the characters they share. Review your team against the new list, then send again.",
  "proposal-conflict":
    "This proposal was changed somewhere else. Reload the saved version before editing again.",
  "limit-reached":
    "This request can’t take another proposal from you. You can have up to 3 active proposals on one request, and a request holds up to 40. Edit or withdraw one instead.",
  "quota-exceeded":
    "You’ve sent many proposals today. Your draft is kept on this device; try again tomorrow.",
  "request-closed":
    "This request is closed and isn’t accepting proposals. Your draft is kept on this device.",
  "request-unavailable": "This request is no longer available.",
  "not-accepting": "This request isn’t accepting proposals from you right now.",
  "proposal-exists":
    "This proposal was already sent. Open My contributions to see it.",
  "proposal-unavailable": "That proposal is no longer available.",
  "command-expired":
    "That attempt is too old to repeat. Check My contributions before sending again.",
  "command-outside-window":
    "That attempt is too old to repeat. Check My contributions before sending again.",
  "stale-generation":
    "EdenForge was restored from a backup. Review your proposal, then send it again.",
  "invalid-input":
    "Some of this can’t be sent. Check the team, the alias and the explanation.",
  "payload-too-large":
    "This proposal is too large to send. Shorten it and try again.",
};

export const contributorMessage = (code: string) =>
  contributor[code] ?? strategyErrorMessages[code] ?? strategyErrorFallback;
