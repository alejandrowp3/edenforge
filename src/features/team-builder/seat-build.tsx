"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { equipmentQuery } from "../catalog/equipment-query";
import {
  buildEntries,
  buildItems,
  type Build,
  type BuildItem,
  type EquipmentReference,
} from "./build";
import { describe, slotLocked, type Entry } from "./equipment-entries";
import { Lock, Plus, ShieldHalf, Sword } from "lucide-react";
import { AlignmentIcon, ArmorIcon, WeaponIcon } from "../../components/icons";
import { BadgeMark, GrastaMark, OreMark } from "./equipment-icons";
import { cn } from "../../lib/cn";

const domains = ["grastas", "weapons", "armor", "ores", "badges"] as const;

const hasCatalogItems = (build: Build | undefined) =>
  buildItems(build).some(
    ({ entry, ore }) => entry.kind === "catalog" || ore?.kind === "catalog",
  );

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
    return { map, settled: !query.isPending };
  }, [query.data, query.isPending]);
}

function entryOf(
  { map, settled }: { map: Map<string, Entry>; settled: boolean },
  entry: EquipmentReference,
) {
  const found =
    entry.kind === "catalog"
      ? map.get(`${entry.domain}:${entry.id}`)
      : undefined;
  return {
    // An item the catalog doesn't have, or a catalog that didn't load, leaves the identifier to read.
    name:
      entry.kind === "user-defined"
        ? entry.name
        : (found?.name ?? (settled ? entry.id : "…")),
    category: found?.category,
  };
}

function Chip({
  icon,
  label,
  empty,
  special,
}: {
  icon: React.ReactNode;
  label: string;
  empty?: boolean;
  special?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex h-7 min-w-0 items-center gap-1.5 rounded-lg border px-1.5 font-sans text-[12px] leading-none",
        empty
          ? "justify-center border-dashed border-text/10 text-text-3"
          : "border-text/10 bg-text/[0.04] text-text",
        special && "border-gold-ink/40 text-gold-ink [.grid_&]:col-span-2",
      )}
    >
      <span className="shrink-0 text-text-2">{icon}</span>
      {!empty && <span className="truncate">{label}</span>}
    </span>
  );
}

function PublicItem({
  item: { field, entry, ore },
  lookup,
  weaponType,
  armorType,
}: {
  item: BuildItem;
  lookup: ReturnType<typeof useEquipmentLookup>;
  weaponType: string | undefined;
  armorType: string | undefined;
}) {
  const { name, category } = entryOf(lookup, entry);
  const noteOf = (reference: EquipmentReference | undefined) =>
    reference?.kind === "user-defined" ? reference.note : undefined;
  return (
    <span
      className={cn(
        "flex min-h-7 min-w-0 items-start gap-1.5 rounded-lg border px-1.5 py-1.5 font-sans text-[12px] leading-tight",
        field === "special"
          ? "border-gold-ink/40 text-gold-ink"
          : "border-text/10 bg-text/[0.04] text-text",
      )}
    >
      <span className="shrink-0 text-text-2">
        {field === "weapon" ? (
          weaponType ? (
            <WeaponIcon weapon={weaponType} size={13} />
          ) : (
            <Sword size={13} aria-hidden="true" />
          )
        ) : field === "armor" ? (
          <ArmorIcon
            armor={armorType}
            size={13}
            fallback={<ShieldHalf size={13} aria-hidden="true" />}
          />
        ) : field === "badges" ? (
          <BadgeMark category={category} size={13} />
        ) : field === "ores" ? (
          <OreMark
            id={entry.kind === "catalog" ? entry.id : undefined}
            size={13}
          />
        ) : (
          <GrastaMark category={category} size={13} />
        )}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
        <span>{name}</span>
        {ore && (
          <span className="text-text-2">Ore: {entryOf(lookup, ore).name}</span>
        )}
        {[noteOf(entry), noteOf(ore)].filter(Boolean).map((note, index) => (
          <span key={index} className="text-text-2">
            {note}
          </span>
        ))}
      </span>
    </span>
  );
}

function GearTile({
  filled,
  children,
}: {
  filled: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "grid h-6 w-7 place-items-center rounded-md border",
        filled
          ? "border-border-control bg-surface-2 text-text"
          : "border-dashed border-border text-text-3",
      )}
    >
      {children}
    </span>
  );
}

function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <span className="flex flex-col gap-1">
      <span className="font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-3">
        {title}
      </span>
      <span className="grid grid-cols-2 gap-1">{children}</span>
    </span>
  );
}

/**
 * What a seat carries, readable without opening the editor: Light or Shadow points, weapon and armor, and the Grastas
 * in a two-by-two grid. A phone seat is too narrow for names, so it shows counts there.
 */
export function SeatBuild({
  build,
  points,
  keepPoints = false,
  lightShadow,
  weaponType,
  armorType,
  variant = "seat",
  plain = false,
}: {
  /** "public" is the read-only list on a shared team: only what is equipped, no empty slots, no editing. */
  variant?: "seat" | "public";
  /** Public list without its top rule, when a heading already sits above it. */
  plain?: boolean;
  build: Build | undefined;
  points: number | undefined;
  /** Keep the place of the points when there are none to show. */
  keepPoints?: boolean;
  lightShadow: "light" | "shadow" | undefined;
  weaponType: string | undefined;
  armorType: string | undefined;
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
  if (variant === "public") {
    const items = buildItems(build);
    if (!items.length && !build?.notes) return null;
    return (
      <span
        className={cn(
          "flex min-w-0 flex-col gap-1 font-sans",
          plain ? "mt-1" : "mt-2 border-t border-border pt-2",
        )}
      >
        {items.map((item, index) => (
          <PublicItem
            key={index}
            item={item}
            lookup={lookup}
            weaponType={weaponType}
            armorType={armorType}
          />
        ))}
        {build?.notes && (
          <span className="text-[13px] leading-[1.45] text-text-2 [overflow-wrap:anywhere]">
            {build.notes}
          </span>
        )}
      </span>
    );
  }
  return (
    <span
      data-seat-equipment=""
      title="Edit equipment"
      className="mt-1.5 flex w-full min-w-0 cursor-pointer flex-col gap-2 rounded-lg pt-1 font-sans transition-colors hover:bg-surface-2/60"
    >
      {(lightShadow && points !== undefined) || keepPoints ? (
        <span
          className={cn(
            "mx-auto inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border-control bg-surface-2 px-1.5 py-0.5 font-sans text-[12px] font-semibold text-text md:gap-1.5 md:px-2.5",
            (!lightShadow || points === undefined) && "invisible",
          )}
        >
          <AlignmentIcon alignment={lightShadow ?? "light"} size={12} />
          {/* Four seats share a phone's width: the icon says which of the two it is. */}
          <span>
            <span className="max-md:sr-only">
              {lightShadow === "light" ? "Light" : "Shadow"}{" "}
            </span>
            {points ?? 0}
          </span>
        </span>
      ) : null}
      <span className="hidden w-full min-w-0 flex-col gap-2 border-t border-border pt-2 md:flex">
        <Group title="Equipment">
          {weapon ? (
            <Chip
              icon={<WeaponIcon weapon={weaponType} size={13} />}
              label={weapon}
            />
          ) : (
            <Chip icon={<Plus size={12} aria-hidden="true" />} label="" empty />
          )}
          {armor ? (
            <Chip
              icon={
                <ArmorIcon
                  armor={armorType}
                  size={13}
                  fallback={<ShieldHalf size={13} aria-hidden="true" />}
                />
              }
              label={armor}
            />
          ) : (
            <Chip icon={<Plus size={12} aria-hidden="true" />} label="" empty />
          )}
        </Group>
        <Group title="Grastas">
          {Array.from({ length: 4 }, (_, index) => {
            const entry = grastas[index];
            if (entry) {
              const { name, category } = entryOf(lookup, entry);
              return (
                <Chip
                  key={index}
                  icon={<GrastaMark category={category} size={13} />}
                  label={name}
                />
              );
            }
            return index === 3 && slotLocked(200, points) ? (
              <Chip
                key={index}
                icon={<Lock size={12} aria-hidden="true" />}
                label=""
                empty
              />
            ) : (
              <Chip
                key={index}
                icon={<Plus size={12} aria-hidden="true" />}
                label=""
                empty
              />
            );
          })}
          {special && (
            <Chip
              special
              icon={<GrastaMark category="special" size={13} />}
              label={entryOf(lookup, special).name}
            />
          )}
        </Group>
      </span>
      <span className="flex flex-col items-center gap-1.5 md:hidden">
        <span className="flex items-center gap-1">
          <GearTile filled={!!weapon}>
            <WeaponIcon weapon={weaponType} size={13} />
          </GearTile>
          <GearTile filled={!!armor}>
            <ArmorIcon
              armor={armorType}
              size={13}
              fallback={<ShieldHalf size={13} aria-hidden="true" />}
            />
          </GearTile>
        </span>
        <span
          className="flex items-center gap-[3px]"
          role="img"
          aria-label={`${grastas.length} of 4 Grastas`}
        >
          {Array.from({ length: 4 }, (_, index) => (
            <span
              key={index}
              aria-hidden="true"
              className={cn(
                "size-2.5 rounded-full border",
                grastas[index]
                  ? "border-gold-ink bg-gold-ink"
                  : "border-border-control",
              )}
            />
          ))}
        </span>
        <span className="flex flex-col text-center font-sans text-[11px] leading-tight text-text-2">
          <span>{itemCount - (special ? 1 : 0)}/2 Gear</span>
          <span>{grastas.length}/4 Grastas</span>
        </span>
      </span>
    </span>
  );
}
