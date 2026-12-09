// Provisional limits from the approved discovery; change only after measurement.
export const limits = {
  title: 120,
  description: 2000,
  constraints: 8,
  constraint: 120,
  videos: 3,
  videoNote: 200,
  videoStart: 43_199,
  phases: 6,
  phaseTitle: 60,
  stepsPerPhase: 20,
  stepsTotal: 40,
  stepText: 400,
  actors: 6,
  turn: 99,
  proposalBytes: 48 * 1024,
  snapshotBytes: 512_000,
  snapshotForms: 2500,
} as const;
// Request form options are provisional; this does not define database expiry policy.
export const requestDurationDays = [7, 30, 90] as const;
