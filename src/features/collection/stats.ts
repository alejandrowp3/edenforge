import type { Form } from "../catalog/schema.ts";
import type { Collection } from "./model.ts";

/**
 * Stellar Awakening statistics. Verified eligibility comes from the catalog; awakenings are what the player recorded.
 * Unknown eligibility is neither available nor unavailable, so recorded awakenings on such forms are counted apart
 * and never inflate the verified numerator.
 */
export function awakeningStats(forms: readonly Form[], collection: Collection) {
  let verifiedEligible = 0;
  let unconfirmedForms = 0;
  let awakenedVerified = 0;
  let awakenedUnconfirmed = 0;
  let awakenedUnavailable = 0;
  for (const form of forms) {
    const progress = Object.hasOwn(collection.forms, form.id)
      ? collection.forms[form.id]
      : undefined;
    const awakened = progress?.owned === true && progress.stellar === true;
    if (form.stellar === true) {
      verifiedEligible += 1;
      if (awakened) awakenedVerified += 1;
    } else if (form.stellar === undefined) {
      unconfirmedForms += 1;
      if (awakened) awakenedUnconfirmed += 1;
    } else if (awakened) {
      awakenedUnavailable += 1;
    }
  }
  return {
    verifiedEligible,
    unconfirmedForms,
    awakenedVerified,
    awakenedUnconfirmed,
    awakenedUnavailable,
    /** Every player-recorded awakening on an owned form. */
    awakenedTotal: awakenedVerified + awakenedUnconfirmed + awakenedUnavailable,
  };
}
