"use client";

import { Dialog } from "../../components/dialog";
import type { Form } from "../catalog/schema";
import {
  withCatalogEdit,
  withGrastaOre,
  type Build,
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
  /** Why this gear can't be sent, for whoever is sending it. */
  problem?: (build: Build) => string | undefined;
  onChange: (build: Build) => void;
  onClose: () => void;
}) {
  const apply = async (change: () => Build): Promise<TeamResult> => {
    try {
      const next = change();
      const message = problem?.(next);
      if (message) return { status: "invalid", message };
      onChange(next);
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
              They haven’t shared their {label}, so every slot is open. The
              second badge needs 120 and the fourth Grasta 200.
            </>
          ) : slotLocked(200, points) ? (
            <>Locked slots follow the points this player has.</>
          ) : null
        }
        build={build}
        writable
        begin={() => null}
        onBuildCatalog={(field, edit) =>
          apply(() => withCatalogEdit(build, field, edit))
        }
        onGrastaOre={({ index, grasta }, edit) =>
          apply(() => withGrastaOre(build, index, edit, grasta))
        }
        onUnsaved={() => {}}
      />
    </Dialog>
  );
}
