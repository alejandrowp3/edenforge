// Argument validation and operator output for the link revocation and request lookup commands, kept free of
// server-only imports so they can be unit tested without a database.
export type RevokeFeature = "collection" | "team";
export type RevokeTarget =
  | { feature: RevokeFeature; by: "id"; id: string }
  | { feature: RevokeFeature; by: "digest"; digest: string };
export type RevokeOutcome = "revoked" | "already-revoked" | "not-found";
/**
 * What the inspection found, as shown to the operator before confirmation. `accountMark` is the first 12 hex
 * characters of the owner's account digest: a pseudonymous operational identifier, not anonymous, and kept
 * private to the operations record.
 */
export type LinkSummary = {
  shareId: string;
  state: "active" | "expired" | "revoked";
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  accountMark: string;
};
export type RevokeResult =
  | { outcome: "not-found" }
  | {
      outcome: "revoked" | "already-revoked";
      shareId: string;
      revokedAt: string;
      accountMark: string;
    };
export type RequestStatus = "open" | "closed" | "expired";
export type FindResult =
  | { outcome: "not-found" }
  | { outcome: "found"; requestId: string; status: RequestStatus };

const shareId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reference = /^(?:(collection|team|request)-)?([a-f0-9]{64})$/;

/**
 * One feature and one link, named by its share id or by its report reference (the SHA-256 of the link token, as
 * the Contact page shows it). A link or a token is never accepted: anything else is refused before a connection
 * opens, and the refusal does not repeat the argument. That does not keep a mistakenly pasted link out of shell
 * history or a process listing; the shell has it before this code runs.
 */
export function parseRevokeTarget(
  feature: unknown,
  identifier: unknown,
): RevokeTarget {
  if (feature !== "collection" && feature !== "team")
    throw new Error("invalid-feature");
  if (typeof identifier !== "string") throw new Error("invalid-link");
  if (shareId.test(identifier)) return { feature, by: "id", id: identifier };
  const match = reference.exec(identifier);
  if (!match) throw new Error("invalid-link");
  // A reference copied from another kind of page names a different link, even if its digest were to match.
  if (match[1] && match[1] !== feature) throw new Error("reference-mismatch");
  return { feature, by: "digest", digest: match[2] };
}

/** A Strategy Request report reference (`request-<64 hex>` or the bare digest), and nothing else. */
export function parseRequestReference(identifier: unknown): string {
  if (typeof identifier !== "string") throw new Error("invalid-reference");
  const match = reference.exec(identifier);
  if (!match) throw new Error("invalid-reference");
  if (match[1] && match[1] !== "request") throw new Error("reference-mismatch");
  return match[2];
}

/** Whether the operator typed exactly the share id that was shown. Anything else cancels. */
export function confirmsTarget(answer: string | null, summary: LinkSummary) {
  return answer !== null && answer.trim() === summary.shareId;
}

/**
 * Shown before anything changes: the target, its state, and what revocation does. No token, token digest,
 * account id or content.
 */
export function revokePrompt(feature: RevokeFeature, summary: LinkSummary) {
  return [
    `Link to revoke: ${feature} share ${summary.shareId}`,
    `  state ${summary.state}, created ${summary.createdAt}, expires ${summary.expiresAt ?? "never"}`,
    `  account ${summary.accountMark} (pseudonymous; keep it in the private operations record only)`,
    "Revocation is irreversible. Nobody, the owner included, can reopen this link; the owner would have to",
    "create a new one. Copies other players already saved are not affected. A restore from an earlier cut",
    "brings the link back until this command is run again from the operations record.",
    "Type the share id to revoke it. Anything else cancels: ",
  ].join("\n");
}

/**
 * The one line the operator keeps in the private operations record. It never contains a token, a complete
 * digest, an account id or any content. A missing record is reported as exactly that, never as a revocation,
 * and is not evidence that such a link never existed.
 */
export function revokeRecord(
  feature: RevokeFeature,
  result: RevokeResult,
  at: Date,
): string {
  const head = `${at.toISOString()} revoke-link ${feature}`;
  return result.outcome === "not-found"
    ? `${head} not-found`
    : `${head} ${result.outcome} share=${result.shareId} revoked-at=${result.revokedAt} account=${result.accountMark}`;
}

/** The lookup's one line: the request id and its status, or not-found. Nothing else. */
export function findRecord(result: FindResult, at: Date): string {
  const head = `${at.toISOString()} find-request`;
  return result.outcome === "not-found"
    ? `${head} not-found`
    : `${head} found request=${result.requestId} status=${result.status}`;
}
