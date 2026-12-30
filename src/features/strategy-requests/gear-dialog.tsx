"use client";

import { Dialog } from "../../components/dialog";
import type { Form } from "../catalog/schema";
import {
  withCatalogEdit,
  withGrastaOre,
  type Build,
  type CatalogEdit,
  type OreEdit,
} from "../team-builder/build";
import { EquipmentPanel } from "../team-builder/build-slots";
import { slotLocked } from "../team-builder/equipment-entries";
import type { TeamResult } from "../team-builder/result";
import { pointsName } from "../team-builder/slot-picker";

/**
 * The Team Builder's own equipment screen, for a character of somebody else. What it changes is a draft on this page,
 * so every change is kept at once and nothing here waits for a save.
 */
export function GearDialog({
  name,
  form,
  build,
  points,
  problem,
  onChange,
  onClose,
}: {
  name: string;
  form: Form | undefined;
  build: Build | undefined;
  /** What the requester said about their Light or Shadow points, if they did. */
  points: number | undefined;
  /** Why a name written by hand can't be sent, for whoever is sending it. */
  problem?: (name: string) => string | undefined;
  onChange: (build: Build) => void;
  onClose: () => void;
}) {
  const apply = async (
    edit: CatalogEdit | OreEdit,
    change: () => Build,
  ): Promise<TeamResult> => {
    // Only what is written now: gear that came with a problem can still be taken off or replaced.
    const message = edit && "typed" in edit ? problem?.(edit.typed) : undefined;
    if (message) return { status: "invalid", message };
    try {
      onChange(change());
      return { status: "saved" };
    } catch (error) {
      return {
        status: "invalid",
        message: error instanceof Error ? error.message : undefined,
      };
    }
  };
  const label = pointsName(form?.lightShadow);
  return (
    <Dialog title={`Gear for ${name}`} wide steady onClose={onClose}>
      <EquipmentPanel
        name={name}
        formId={form?.id}
        weaponType={form?.weapon}
        armorType={form?.armor}
        lightShadow={form?.lightShadow}
        points={points}
        openWithoutPoints
        pointsHelp={
          points === undefined ? (
            <>
              We don’t know their {label}, so every slot is open. The second
              badge needs 120 and the fourth Grasta 200.
            </>
          ) : slotLocked(200, points) ? (
            <>Locked slots follow the points this player has.</>
          ) : null
        }
        build={build}
        writable
        begin={() => null}
        onBuildCatalog={(field, edit) =>
          apply(edit, () => withCatalogEdit(build, field, edit))
        }
        onGrastaOre={({ index, grasta }, edit) =>
          apply(edit, () => withGrastaOre(build, index, edit, grasta))
        }
        onUnsaved={() => {}}
      />
    </Dialog>
  );
}
