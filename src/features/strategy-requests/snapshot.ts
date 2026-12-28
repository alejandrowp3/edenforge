import { progressSchema, type Collection } from "../collection/model.ts";
import type { Form } from "../catalog/schema.ts";
import type { CollectionAvailability } from "../team-builder/composition.ts";
import type { PublicTeam } from "../team-sharing/projection.ts";
import {
  disclosureSchema,
  snapshotSchema,
  type RequestedCharacters,
  type StrategySnapshot,
} from "./schema.ts";

/** Only explicitly owned forms leave the source collection. Unknown catalog IDs remain visible. */
export function projectStrategySnapshot(
  input: unknown,
  flags: unknown,
  catalog: ReadonlyMap<string, Form>,
): StrategySnapshot {
  const collection = progressSchema.parse(input);
  const disclosure = disclosureSchema.parse(flags);
  const forms = Object.entries(collection.forms)
    .filter(([, p]) => p.owned)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([formId, p]) => {
      const identityId = catalog.get(formId)?.identityId;
      return {
        formId,
        awakened: disclosure.stellar ? (p.stellar ?? null) : null,
        rarity: disclosure.rarity ? (p.rarity ?? null) : null,
        points:
          disclosure.points && identityId
            ? (collection.points[identityId] ?? null)
            : null,
      };
    });
  return snapshotSchema.parse({ version: 1, disclosure, forms });
}

/**
 * What the requester says about their team, added to the projected collection. A field left out keeps what the request
 * already publishes, so refreshing the collection never drops the team; `null` removes it.
 */
export function withRequestedTeam(
  snapshot: StrategySnapshot,
  asked: { team?: PublicTeam | null; characters?: RequestedCharacters },
  published?: Pick<StrategySnapshot, "team" | "characters">,
): StrategySnapshot {
  const team = asked.team === undefined ? published?.team : asked.team;
  const characters = asked.characters ?? published?.characters;
  return snapshotSchema.parse({
    ...snapshot,
    ...(team ? { team } : {}),
    ...(characters ? { characters } : {}),
  });
}

/** Only disclosed fields are represented. Use formAvailability for labels: CollectionAvailability's
 * "not-recorded" means absent from this snapshot, never a claim about the player's collection. */
export function snapshotCollectionAvailability(
  input: unknown | null,
  catalog: ReadonlyMap<string, Form>,
): CollectionAvailability {
  if (input === null) return { status: "unavailable" };
  const snapshot = snapshotSchema.parse(input);
  const collection: Collection = { forms: {}, points: {} };
  for (const form of snapshot.forms) {
    collection.forms[form.formId] = {
      owned: true,
      ...(form.awakened !== null ? { stellar: form.awakened } : {}),
      ...(form.rarity !== null ? { rarity: form.rarity } : {}),
    };
    const identity = catalog.get(form.formId)?.identityId;
    if (identity && form.points !== null) {
      const previous = collection.points[identity];
      if (previous !== undefined && previous !== form.points)
        throw new Error("invalid-input");
      collection.points[identity] = form.points;
    }
  }
  return { status: "available", collection };
}
