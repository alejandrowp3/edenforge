"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { equipmentQuery } from "../catalog/equipment-query";
import { buildEntries, type Build, type EquipmentReference } from "./build";
import { describe, slotLocked, type Entry } from "./equipment-entries";
import { Lock, Plus, ShieldHalf } from "lucide-react";
import { AlignmentIcon, ArmorIcon, WeaponIcon } from "../../components/icons";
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
        "flex h-7 min-w-0 items-center gap-1.5 rounded-lg border px-1.5 text-[12px] leading-none",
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
      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-text-3">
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
  lightShadow,
  weaponType,
  armorType,
  variant = "seat",
  plain = false,
  collectionKnown = true,
}: {
  /** False while the player's collection is not loaded (Cloud teams before ownership loads): points are unknown, so no slot looks locked. */
  collectionKnown?: boolean;
  /** "public" is the read-only list on a shared team: only what is equipped, no empty slots, no editing. */
  variant?: "seat" | "public";
  /** Public list without its top rule, when a heading already sits above it. */
  plain?: boolean;
  build: Build | undefined;
  points: number | undefined;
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
  const pointsText =
    lightShadow && points !== undefined
      ? `${lightShadow === "light" ? "Light" : "Shadow"} ${points}`
      : null;
  if (variant === "public") {
    if (!weapon && !armor && !grastas.length && !special) return null;
    return (
      <span
        className={cn(
          "flex min-w-0 flex-col gap-1 font-sans",
          plain ? "mt-1" : "mt-2 border-t border-border pt-2",
        )}
      >
        {weapon && (
          <Chip
            icon={<WeaponIcon weapon={weaponType} size={13} />}
            label={weapon}
          />
        )}
        {armor && (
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
        )}
        {[...grastas, ...(special ? [special] : [])].map((entry, index) => {
          const { name, category } = entryOf(lookup, entry);
          return (
            <Chip
              key={index}
              special={entry === special}
              icon={<GrastaMark category={category} size={13} />}
              label={name}
            />
          );
        })}
      </span>
    );
  }
  return (
    <span
      data-seat-equipment=""
      title="Edit equipment"
      className="mt-1.5 flex w-full min-w-0 cursor-pointer flex-col gap-2 rounded-lg pt-1 font-sans transition-colors hover:bg-surface-2/60"
    >
      {pointsText && (
        <span className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-border-control bg-surface-2 px-2.5 py-0.5 text-[12px] font-semibold text-text">
          {lightShadow && <AlignmentIcon alignment={lightShadow} size={12} />}
          {pointsText}
        </span>
      )}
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
            return index === 3 && collectionKnown && slotLocked(200, points) ? (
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
        <span className="flex flex-col text-center text-[11px] leading-tight text-text-2">
          <span>{itemCount - (special ? 1 : 0)}/2 Gear</span>
          <span>{grastas.length}/4 Grastas</span>
        </span>
      </span>
    </span>
  );
}
