"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Sword } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { equipmentQuery } from "../catalog/equipment-query";
import { buildEntries, type BuildField } from "./build";
import {
  EquipmentPanel,
  hasCatalogItems,
  summaryGroups,
  type BuildBoardProps,
  type Group,
} from "./build-slots";
import { describe, slotLocked, type Entry } from "./equipment-entries";
import { useRecordedPoints } from "./runtime";
import { pointsName } from "./slot-picker";

const { weapon, armor, special, badges, grastas } = summaryGroups;

/** Why a slot is locked, for a character of one's own: the points are the ones recorded in the Collection. */
function RecordedPointsHelp({
  points,
  lightShadow,
}: Pick<BuildBoardProps<unknown>, "points" | "lightShadow">) {
  const recorded = useRecordedPoints();
  const pointsLabel = pointsName(lightShadow);
  const collection = (
    <Link
      href="/"
      className="rounded-sm font-medium text-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
    >
      My Collection
    </Link>
  );
  return (
    <>
      {points === undefined ? (
        recorded.state === "read" ? (
          <>
            The second badge and the fourth Grasta stay locked until the{" "}
            {pointsLabel} are known. Record them in {collection}, for a
            character marked as owned.
          </>
        ) : recorded.state === "failed" ? (
          <>
            The recorded {pointsLabel} could not be read, so the second badge
            and the fourth Grasta stay locked.{" "}
            {recorded.retry ? (
              <button
                type="button"
                aria-disabled={recorded.retrying || undefined}
                onClick={() => void recorded.retry?.()}
                className="rounded-sm font-medium text-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
              >
                {recorded.retrying ? "Trying again…" : "Try again"}
              </button>
            ) : (
              <>Open {collection} to check them.</>
            )}
          </>
        ) : (
          <span role="status">
            {recorded.state === "paused"
              ? `Waiting for a network connection to read the ${pointsLabel}.`
              : `Reading the ${pointsLabel} recorded in My Collection…`}
          </span>
        )
      ) : (
        slotLocked(200, points) && (
          <>Locked slots follow the points recorded in {collection}.</>
        )
      )}
    </>
  );
}

/**
 * The build in the seat console is one summary row. The slots live in a dialog that follows the game's Change Equipment
 * screen: the board first, and a list of items in place of the board when a slot is tapped.
 */
export function BuildBoard<Token>(
  props: Omit<BuildBoardProps<Token>, "openWithoutPoints" | "pointsHelp"> & {
    /** Open the equipment dialog on arrival, or when this turns true. The seat card asks for it. */
    autoOpen?: boolean;
    onAutoOpened?: () => void;
  },
) {
  const { name, build, autoOpen, onAutoOpened } = props;
  const [open, setOpen] = useState(false);
  // On a phone the seat console is itself a modal sheet that opens in the same commit. Open this dialog one task
  // later so it is shown after the sheet and stays on top of it; opened in the same commit it ends up underneath.
  useEffect(() => {
    if (!autoOpen) return;
    const timer = setTimeout(() => {
      setOpen(true);
      onAutoOpened?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [autoOpen, onAutoOpened]);
  const query = useQuery({
    ...equipmentQuery,
    enabled: hasCatalogItems(build),
  });
  const lookup = useMemo(() => {
    const map = new Map<string, Entry>();
    if (query.data)
      for (const domain of [
        "grastas",
        "weapons",
        "armor",
        "ores",
        "badges",
      ] as const)
        for (const entry of describe(query.data, domain))
          map.set(`${domain}:${entry.id}`, entry);
    return map;
  }, [query.data]);
  const nameOf = (field: BuildField) => {
    const entry = buildEntries(build, field)[0];
    if (!entry) return null;
    return entry.kind === "user-defined"
      ? entry.name
      : (lookup.get(`${entry.domain}:${entry.id}`)?.name ?? entry.id);
  };
  const bare = [weapon, armor, special, badges, grastas].every(
    (group) => buildEntries(build, group.field).length === 0,
  );
  const count = (group: Group) =>
    `${Math.min(buildEntries(build, group.field).length, group.slots)}/${group.slots}`;
  const grastaSummary = (() => {
    const names = buildEntries(build, "grastas").map((entry) =>
      entry.kind === "user-defined"
        ? entry.name
        : (lookup.get(`${entry.domain}:${entry.id}`)?.name ?? entry.id),
    );
    return names.length
      ? `${count(grastas)} · ${names.join(", ")}`
      : count(grastas);
  })();
  return (
    <section aria-label={`Build for ${name}`} className="flex flex-col gap-2">
      <h4 className="m-0 font-serif text-[13.5px] font-semibold text-text">
        Equipment
      </h4>
      {bare ? (
        <p className="m-0 font-sans text-[14px] text-text-2">
          Nothing equipped yet.
        </p>
      ) : (
        <dl className="m-0 grid gap-x-4 gap-y-1 font-sans text-[14px] [grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr))]">
          <SummaryItem label="Weapon" value={nameOf("weapon")} />
          <SummaryItem label="Armor" value={nameOf("armor")} />
          <SummaryItem label="Special" value={nameOf("special")} />
          <SummaryItem label="Badges" value={count(badges)} muted />
          <SummaryItem
            label="Grastas"
            value={grastaSummary}
            muted={buildEntries(build, "grastas").length === 0}
            wide
          />
        </dl>
      )}
      <Button
        className="self-start"
        onClick={() => setOpen(true)}
        icon={<Sword size={16} aria-hidden="true" />}
      >
        Edit equipment
      </Button>
      {open && (
        <Dialog
          title={`Equipment for ${name}`}
          wide
          steady
          onClose={() => setOpen(false)}
        >
          <EquipmentPanel
            {...props}
            pointsHelp={
              <RecordedPointsHelp
                points={props.points}
                lightShadow={props.lightShadow}
              />
            }
          />
        </Dialog>
      )}
    </section>
  );
}

function SummaryItem({
  label,
  value,
  muted,
  wide,
}: {
  label: string;
  value: string | null;
  muted?: boolean;
  wide?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-baseline gap-2",
        wide && "col-span-full",
      )}
    >
      <dt className="shrink-0 text-text-2">{label}</dt>
      <dd
        className={cn(
          "m-0 truncate font-stretch-normal",
          muted || !value ? "text-text-2" : "text-text",
          muted && "tabular-nums",
        )}
      >
        {value ?? "Empty"}
      </dd>
    </div>
  );
}
