import {
  buildItems,
  buildSchema,
  isEmptyBuild,
  type Build,
  type EquipmentReference,
} from "../team-builder/build.ts";
import { slotCounts } from "../team-builder/equipment-entries.ts";
import type { PublicTeam } from "../team-sharing/projection.ts";

/** What the characters of a proposal carry. It is kept by character, so it goes with them wherever they are placed. */
export type Gear = Readonly<Record<string, Build>>;

const bare = (entry: EquipmentReference) =>
  entry.kind === "catalog"
    ? { kind: entry.kind, domain: entry.domain, id: entry.id }
    : { kind: entry.kind, name: entry.name };

/**
 * A build with what the game's own screen has room for and nothing else: no notes, and no ores from before an ore
 * belonged to a Grasta. Whoever proposes a team is never shown those, so they are not sent in their name.
 */
export function plainBuild(build: Build | undefined): Build | undefined {
  if (!build) return undefined;
  const grastas = (build.grastas ?? [])
    .slice(0, slotCounts.grastas)
    .map((grasta) => ({
      ...bare(grasta),
      ...(grasta.ore ? { ore: bare(grasta.ore) } : {}),
    }));
  const armor = (build.armor ?? []).slice(0, slotCounts.armor).map(bare);
  const badges = (build.badges ?? []).slice(0, slotCounts.badges).map(bare);
  const plain = {
    ...(grastas.length ? { grastas } : {}),
    ...(build.special ? { special: bare(build.special) } : {}),
    ...(build.weapon ? { weapon: bare(build.weapon) } : {}),
    ...(armor.length ? { armor } : {}),
    ...(badges.length ? { badges } : {}),
  } as Build;
  if (isEmptyBuild(plain)) return undefined;
  const named = buildItems(plain).some(
    ({ entry, ore }) => entry.kind === "catalog" || ore?.kind === "catalog",
  );
  return buildSchema.parse(
    named ? { ...plain, catalogVersion: build.catalogVersion } : plain,
  );
}

/** The gear of whoever is in the team. Someone taken out keeps theirs in the draft, in case they come back. */
export function gearOf(slots: readonly (string | null)[], gear: Gear): Gear {
  return Object.fromEntries(
    slots.flatMap((formId) => {
      const build = formId ? plainBuild(gear[formId]) : undefined;
      return formId && build ? [[formId, build] as const] : [];
    }),
  );
}

export const teamGear = (team: PublicTeam): Gear =>
  gearOf(
    team.slots.map((slot) => slot.assignment?.formId ?? null),
    Object.fromEntries(
      team.slots.flatMap(({ assignment }) =>
        assignment?.build ? [[assignment.formId, assignment.build]] : [],
      ),
    ),
  );

/** How many things a character carries, an ore being part of its Grasta. */
export const gearCount = (build: Build | undefined) => buildItems(build).length;
