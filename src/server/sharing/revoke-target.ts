// Argument validation and operator output for the link revocation command, kept free of server-only imports so
// it can be unit tested without a database.
export type RevokeFeature = "collection" | "team";
export type RevokeTarget =
  | { feature: RevokeFeature; by: "id"; id: string }
  | { feature: RevokeFeature; by: "digest"; digest: string };
export type RevokeOutcome = "revoked" | "already-revoked" | "not-found";
export type RevokeResult =
  | { outcome: "not-found" }
  | {
      outcome: "revoked" | "already-revoked";
      shareId: string;
      revokedAt: string;
      /** First 12 hex characters of the owner's account digest: enough to group records, not to identify. */
      accountMark: string;
    };

const shareId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reference = /^(?:(collection|team|request)-)?([a-f0-9]{64})$/;

/**
 * One feature and one link, named by its share id or by its report reference (the SHA-256 of the link token, as
 * the Contact page shows it). There is deliberately no way to pass a token or a URL: anything else is refused
 * before a connection opens, so a link never reaches the command line, shell history or a log.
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

/**
 * The one line the operator keeps in the operations record. It never contains a token, a token digest, an
 * account id or any content. A missing record is reported as exactly that, never as a revocation.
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
