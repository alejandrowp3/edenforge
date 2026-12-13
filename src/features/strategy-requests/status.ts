import type { Form } from "../catalog/schema.ts";
import type { StrategySnapshot } from "./schema.ts";

export type FormAvailability =
  | { ownership: "not-shared-as-owned" }
  | {
      ownership: "owned";
      awakening:
        | "awakened"
        | "awakened-unconfirmed"
        | "awakened-not-eligible"
        | "eligible-not-awakened"
        | "not-awakened-eligibility-unknown"
        | "not-eligible"
        | "unknown";
      recordedAwakened: boolean | null;
      rarity: number | null;
      points: number | null;
    };

/** Absence never discloses whether a form is unowned or merely not shared. */
export function formAvailability(
  snapshot: StrategySnapshot,
  formId: string,
  catalog: ReadonlyMap<string, Form>,
): FormAvailability {
  // One lookup is fine here; a view that asks per row builds a SnapshotIndex
  // (builder/snapshot-index.ts) once and uses availabilityOf instead (S1a).
  return availabilityOf(
    snapshot.forms.find((entry) => entry.formId === formId),
    formId,
    catalog,
  );
}

/** The same derivation for an entry already looked up. */
export function availabilityOf(
  form: StrategySnapshot["forms"][number] | undefined,
  formId: string,
  catalog: ReadonlyMap<string, Form>,
): FormAvailability {
  if (!form) return { ownership: "not-shared-as-owned" };
  const eligible = catalog.get(formId)?.stellar;
  const awakening =
    form.awakened === true
      ? eligible === true
        ? "awakened"
        : eligible === false
          ? "awakened-not-eligible"
          : "awakened-unconfirmed"
      : form.awakened === null
        ? "unknown"
        : eligible === true
          ? "eligible-not-awakened"
          : eligible === false
            ? "not-eligible"
            : "not-awakened-eligibility-unknown";
  return {
    ownership: "owned",
    awakening,
    recordedAwakened: form.awakened,
    rarity: form.rarity,
    points: form.points,
  };
}
