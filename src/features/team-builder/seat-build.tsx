"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { equipmentQuery } from "../catalog/equipment-query";
import { buildEntries, type Build, type EquipmentReference } from "./build";
import { describe, type Entry } from "./equipment-entries";
import { GrastaMark } from "./equipment-icons";
import { cn } from "../../lib/cn";

const domains = ["grastas", "weapons", "armor", "ores", "badges"] as const;

function hasCatalogItems(build: Build | undefined) {
  return (
    (["weapon", "armor", "special", "badges", "grastas"] as const).some(
      (field) => buildEntries(build, field).some((e) => e.kind === "catalog"),
    ) || !!build?.grastas?.some((g) => g.ore?.kind === "catalog")
  );
}

/** Names of the catalog items in a build. Loads the equipment catalog only when the build names something from it. */
function useEquipmentLookup(build: Build | undefined) {
  const query = useQuery({
    ...equipmentQuery,
    enabled: hasCatalogItems(build),
  });
  return useMemo(() => {
    const map = new Map<string, Entry>();
    if (query.data)
      for (const domain of domains)
        for (const entry of describe(query.data, domain))
          map.set(`${domain}:${entry.id}`, entry);
    return map;
  }, [query.data]);
}

function entryOf(lookup: Map<string, Entry>, entry: EquipmentReference) {
  const found =
    entry.kind === "catalog"
      ? lookup.get(`${entry.domain}:${entry.id}`)
      : undefined;
  return {
    name: entry.kind === "user-defined" ? entry.name : (found?.name ?? "…"),
    category: found?.category,
  };
}

/**
 * What a seat carries, readable without opening the editor: Light or Shadow points, weapon, armor and the Grastas
 * by name. On a phone the seat is too narrow for names, so it shows counts there.
 */
export function SeatBuild({
  build,
  points,
  lightShadow,
}: {
  build: Build | undefined;
  points: number | undefined;
  lightShadow: "light" | "shadow" | undefined;
}) {
  const lookup = useEquipmentLookup(build);
  const first = (field: "weapon" | "armor") => {
    const entry = buildEntries(build, field)[0];
    return entry ? entryOf(lookup, entry).name : null;
  };
  const weapon = first("weapon");
  const armor = first("armor");
  const grastas = buildEntries(build, "grastas");
  const special = buildEntries(build, "special")[0];
  const itemCount = [weapon, armor].filter(Boolean).length + (special ? 1 : 0);
  const pointsText =
    lightShadow && points !== undefined
      ? `${lightShadow === "light" ? "Light" : "Shadow"} ${points}`
      : null;
  if (!pointsText && !weapon && !armor && !grastas.length && !special)
    return null;
  return (
    <span className="mt-1.5 flex min-w-0 flex-col gap-0.5 border-t border-border pt-1.5 font-sans text-[12px] leading-tight text-text-2">
      {pointsText && (
        <span className="font-semibold text-text">{pointsText}</span>
      )}
      <span className="hidden min-w-0 flex-col gap-0.5 md:flex">
        {weapon && <span className="truncate">{weapon}</span>}
        {armor && <span className="truncate">{armor}</span>}
        {[...grastas, ...(special ? [special] : [])].map((entry, index) => {
          const { name, category } = entryOf(lookup, entry);
          return (
            <span
              key={index}
              className={cn(
                "flex min-w-0 items-center gap-1",
                entry === special && "text-gold-ink",
              )}
            >
              <GrastaMark category={category} size={12} className="shrink-0" />
              <span className="truncate">{name}</span>
            </span>
          );
        })}
      </span>
      {(itemCount > 0 || grastas.length > 0) && (
        <span className="flex flex-col md:hidden">
          {itemCount > 0 && <span>{itemCount} items</span>}
          {grastas.length > 0 && <span>{grastas.length}/4 Grastas</span>}
        </span>
      )}
    </span>
  );
}
