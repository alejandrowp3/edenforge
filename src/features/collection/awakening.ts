/**
 * How a recorded Stellar Awakening relates to the catalog. The catalog value is a game fact;
 * the recorded value is the player's own data and never proves eligibility.
 */
export type AwakeningRecord = "none" | "verified" | "unconfirmed" | "disputed";

export function awakeningRecord(
  eligibility: boolean | undefined,
  recorded: boolean,
): AwakeningRecord {
  if (!recorded) return "none";
  if (eligibility === true) return "verified";
  return eligibility === false ? "disputed" : "unconfirmed";
}

/** Wording that fits the owner's view and a read-only view of someone else's collection. */
export const awakeningRecordText: Record<
  AwakeningRecord,
  { label: string; short: string }
> = {
  none: { label: "Not awakened", short: "Not awakened" },
  verified: { label: "Stellar Awakened", short: "Awakened" },
  unconfirmed: {
    label: "Stellar Awakening recorded, eligibility not confirmed",
    short: "Recorded, not confirmed",
  },
  disputed: {
    label:
      "Stellar Awakening recorded, but the catalog lists none for this form",
    short: "Recorded, catalog lists none",
  },
};
