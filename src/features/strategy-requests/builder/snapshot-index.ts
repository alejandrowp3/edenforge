import type { Form } from "../../catalog/schema.ts";
import type { RequestedCharacters, StrategySnapshot } from "../schema.ts";
import { availabilityOf, type FormAvailability } from "../status.ts";

type Entry = StrategySnapshot["forms"][number];

/**
 * The requester's disclosed snapshot, indexed once by form id (S1a: a list or
 * picker must never scan `snapshot.forms` once per row). It is built only from
 * the snapshot the request discloses right now, never from the contributor's
 * own collection.
 */
export type SnapshotIndex = {
  version: number;
  disclosure: StrategySnapshot["disclosure"];
  forms: ReadonlyMap<string, Entry>;
  /** Snapshot order, for listing; ids missing from the catalog stay in it. */
  ids: readonly string[];
  /** The team the requester uses now, when they attached one. */
  team?: StrategySnapshot["team"];
  /** Characters of that team the requester did not share as owned: they are theirs to use all the same. */
  teamOnly: readonly string[];
  characters?: RequestedCharacters;
};

export function indexSnapshot(
  snapshot: StrategySnapshot,
  version: number,
): SnapshotIndex {
  const forms = new Map<string, Entry>();
  for (const entry of snapshot.forms) forms.set(entry.formId, entry);
  return {
    version,
    disclosure: snapshot.disclosure,
    forms,
    ids: snapshot.forms.map((entry) => entry.formId),
    ...(snapshot.team ? { team: snapshot.team } : {}),
    teamOnly: [
      ...new Set(
        (snapshot.team?.slots ?? []).flatMap(({ assignment }) =>
          assignment && !forms.has(assignment.formId)
            ? [assignment.formId]
            : [],
        ),
      ),
    ],
    ...(snapshot.characters ? { characters: snapshot.characters } : {}),
  };
}

/** Constant-time `formAvailability`. Absent means "not shared as owned", never "not owned". */
export const availabilityIn = (
  index: SnapshotIndex,
  formId: string,
  catalog: ReadonlyMap<string, Form>,
): FormAvailability => availabilityOf(index.forms.get(formId), formId, catalog);
