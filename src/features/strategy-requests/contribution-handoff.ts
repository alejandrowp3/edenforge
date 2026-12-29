import type { ReactNode } from "react";
import type { Draft } from "./builder/draft.ts";
import type { OpenRequest } from "./public-request.ts";

/**
 * The narrow seam between the public request page (P6) and the contextual builder (P7).
 *
 * P6 owns everything up to an explicit, signed-in "Next" action: the visitor picks characters there, and that is all it
 * knows. It never reads the visitor's collection and, for a signed-in visitor, never submits or transmits anything.
 * When the action is chosen it hands the builder exactly this, in memory:
 *
 * - `account`: the signed-in account at the moment of the action. The builder must discard its draft and ask again if
 *   the session's account is different from this one at any later point.
 * - `token`: the capability from the address-bar fragment. It is needed to submit through the P4 contributor command
 *   (the author passes the link as its capability). It stays in memory: the builder must not store it, log it, put it
 *   in a URL path or query, send it anywhere but that command, or include it in an error report.
 * - `request`: the open request as resolved (identity, challenge, constraints, videos, the disclosed snapshot and its
 *   version). A builder that submits against an older snapshot is refused with `snapshot-stale` by the server.
 * - `draft`: the team as it stands on the page. It is what the builder opens with.
 *
 * `exit` returns to the request page. Without a `renderBuilder` the page shows that contributing is not available yet
 * and does nothing else: there is no placeholder workflow.
 */
export type ContributionHandoff = {
  account: string;
  token: string;
  request: OpenRequest;
  /** The requester's constraints, one per line as they wrote them. */
  constraints?: readonly string[];
  draft?: Draft;
  exit: () => void;
};

/** Supplied by P7. Returning `null` keeps the request page. */
export type RenderBuilder = (handoff: ContributionHandoff) => ReactNode;
