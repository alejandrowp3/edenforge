// Field limits are the approved discovery values. The byte ceilings below were
// measured in S1a and decided in §21 of the technical plan (D-S1a-1); see
// docs/strategy-requests-s1a-measurements.md. Field limits count UTF-16 code
// units, byte ceilings count the UTF-8 bytes of the compact JSON.
export const limits = {
  title: 120,
  description: 2000,
  constraints: 8,
  constraint: 120,
  videos: 3,
  videoNote: 200,
  videoStart: 43_199,
  alias: 40,
  phases: 6,
  phaseTitle: 60,
  stepsPerPhase: 20,
  stepsTotal: 40,
  stepText: 400,
  actors: 6,
  turn: 99,
  // 98,304. Covers the maximum shape in Japanese (88,666 bytes measured) with
  // headroom; the matching column check is octet_length(content::text)<=131,072.
  proposalBytes: 96 * 1024,
  // 32,768. Deliberately non-binding: the largest valid request input measures
  // 11,349 bytes. Its own constant, so it no longer borrows snapshotBytes.
  requestBytes: 32 * 1024,
  snapshotBytes: 512_000,
  snapshotForms: 2500,
} as const;
// Request form options are provisional; this does not define database expiry policy.
export const requestDurationDays = [7, 30, 90] as const;
