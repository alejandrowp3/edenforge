import { copyPublicTeam } from "../team-sharing/copy.ts";
import type { Team } from "../team-builder/model.ts";
import type { ProposalEnvelope } from "./schema.ts";

/**
 * Save to my teams (P9b): what a copy of a proposal contains and how a copy is
 * recognised later. Shared by the server, which makes the copy, and the tests.
 */

/**
 * The origin a copy of one proposal revision is filed under in the Cloud
 * library. The leading label keeps it apart from every other origin the
 * library records (a Guest library's team is filed under `[libraryId, teamId]`),
 * so no other source can ever match it. The request is part of it because a
 * proposal only exists inside its request.
 */
export const proposalOriginParts = (
  requestId: string,
  proposalId: string,
  revision: number,
) => ["strategy-proposal", requestId, proposalId, revision] as const;

/**
 * The independent team a proposal revision becomes (D15): the formation, the
 * sidekicks and the explanation the contributor wrote for it, under new IDs.
 * Combat guidance and video references stay with the proposal; nothing in the
 * team's schema could hold them, and nothing here tries to.
 */
export function proposalTeam(
  envelope: ProposalEnvelope,
  makeId: () => string,
): Team {
  return copyPublicTeam(envelope.team, makeId);
}
