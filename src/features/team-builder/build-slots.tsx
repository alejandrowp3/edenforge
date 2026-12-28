"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Gem,
  Hexagon,
  Lock,
  Medal,
  Plus,
  Shield,
  Star,
  Sword,
  X,
} from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { WeaponIcon, weaponName } from "../../components/icons";
import { cn } from "../../lib/cn";
import { useSettled } from "./double-click";
import { BadgeMark, GrastaMark, OreMark } from "./equipment-icons";
import { equipmentQuery } from "../catalog/equipment-query";
import {
  buildEntries,
  type Build,
  type CatalogEdit,
  type OreEdit,
  type BuildField,
  type EquipmentReference,
} from "./build";
import { describe, slotLocked, type Entry } from "./equipment-entries";
import { explainResult, useRecordedPoints, type TeamResult } from "./runtime";
import { pointsName, SlotPicker, type Picking } from "./slot-picker";

export type BuildBoardProps<Token> = {
  name: string;
  /** What this character can equip, from the character catalog. Absent when the catalog does not say. */
  weaponType?: string;
  armorType?: string;
  /** The character's form ID, to offer its own Valor Chant Grasta first in the special slot. */
  formId?: string;
  /** Open the equipment dialog on arrival, or when this turns true. The seat card asks for it. */
  autoOpen?: boolean;
  onAutoOpened?: () => void;
  /** Light or Shadow points recorded for the character. Some slots are locked while they fall short of a threshold. */
  points?: number;
  /** Which of the two the character collects. Absent when the catalog does not say. */
  lightShadow?: "light" | "shadow";
  build: Build | undefined;
  writable: boolean;
  begin: () => Token;
  onBuildCatalog: (
    field: BuildField,
    edit: CatalogEdit,
    token: Token,
  ) => Promise<TeamResult>;
  /** Set, replace or clear (null) the ore of one Grasta. */
  onGrastaOre: (
    of: OreSlot,
    edit: OreEdit,
    token: Token,
  ) => Promise<TeamResult>;
  /** A change was not saved, and the equipment is no longer open to say so. */
  onUnsaved: (result: TeamResult) => void;
};

/** The Grasta an ore belongs to, and its position in the list. */
export type OreSlot = { index: number; grasta: EquipmentReference };

export type Group = {
  field: BuildField;
  label: string;
  noun: string;
  Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  /**
   * How many slots the game shows for this field, as laid out on its Change Equipment screen. Empty slots are drawn up
   * to this number; a build that holds more keeps showing them. A field with 0 slots draws none.
   */
  slots: number;
  /** Points needed to unlock each slot, by slot number. A missing entry means unlocked. */
  unlocks?: number[];
  /** A new pick replaces the one in the slot (a weapon) instead of taking the next slot. */
  single?: boolean;
};

const weapon: Group = {
  field: "weapon",
  label: "Weapon",
  noun: "weapon",
  Icon: Sword,
  slots: 1,
  single: true,
};
const armor: Group = {
  field: "armor",
  label: "Armor",
  noun: "armor",
  Icon: Shield,
  slots: 1,
};
/** The points a position asks for. One past the last slot, which a copied team can have, asks for as many as the last. */
const slotNeed = (group: Group, index: number) =>
  group.unlocks?.[Math.min(index, group.slots - 1)] ?? 0;

const badges: Group = {
  field: "badges",
  label: "Badges",
  noun: "badge",
  Icon: Medal,
  slots: 2,
  unlocks: [0, 120],
};
const grastas: Group = {
  field: "grastas",
  label: "Grastas",
  noun: "Grasta",
  Icon: Hexagon,
  slots: 4,
  unlocks: [0, 0, 0, 200],
};
const special: Group = {
  field: "special",
  label: "Special Grasta",
  noun: "special Grasta",
  Icon: Star,
  slots: 1,
  single: true,
};
/** The ore of one Grasta. It is not a list in the build; the picker edits the ore of the Grasta that opened it. */
const oreOfGrasta: Group = {
  field: "ores",
  label: "Ores",
  noun: "ore",
  Icon: Gem,
  slots: 0,
};
/** Ores recorded before an ore belonged to a Grasta. They stay visible so they can be removed. */
const legacyOres = oreOfGrasta;
const allGroups = [weapon, armor, badges, grastas, special, legacyOres];

/** True when the build holds a catalog reference anywhere, including the ore of a Grasta. */
function hasCatalogItems(build: Build | undefined) {
  return (
    allGroups.some((g) =>
      buildEntries(build, g.field).some((e) => e.kind === "catalog"),
    ) || !!build?.grastas?.some((g) => g.ore?.kind === "catalog")
  );
}

/**
 * What the character carries, laid out like the game's Change Equipment screen: one weapon, one armor, two badges and
 * four Grasta slots. Tap a slot to choose from the catalog or type a name; tap the cross to clear it. The catalog is
 * fetched when the build already holds catalog items, or when a picker opens.
 */
function EquipmentPanel<Token>(props: BuildBoardProps<Token>) {
  const { build, writable } = props;
  const [picking, setPicking] = useState<Picking | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const hasCatalog = hasCatalogItems(build);
  const query = useQuery({
    ...equipmentQuery,
    enabled: hasCatalog || picking !== null,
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

  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  /** Says why something was not saved: here, or outside once the equipment is closed. */
  function report(result: TeamResult) {
    if (result.status === "saved") return setMessage(null);
    if (gone.current) return props.onUnsaved(result);
    setMessage(explainResult(result));
  }

  async function removeEntry(
    group: Group,
    entry: EquipmentReference,
    at: number,
  ) {
    const result = await props.onBuildCatalog(
      group.field,
      { remove: entry, at },
      props.begin(),
    );
    report(result);
  }

  // The button that opened the dialog or was cleared may be gone; land on the group instead of the page.
  const board = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<{ field: BuildField } | null>(
    null,
  );
  const focusGroup = (field: BuildField) => setFocusTarget({ field });
  const focused = useRef(focusTarget);
  useEffect(() => {
    // While a Cloud save waits for its answer the slots are off and cannot take the focus.
    if (!focusTarget || !writable || focused.current === focusTarget) return;
    focused.current = focusTarget;
    if (document.activeElement !== document.body) return;
    board.current
      ?.querySelector<HTMLElement>(`[data-slots="${focusTarget.field}"] button`)
      ?.focus();
  }, [focusTarget, writable]);

  // Enter held down or pressed twice would press the slot that has just taken the focus after a choice, or remove the
  // item that has just moved up after a removal. Space does the same.
  const chosenAt = useRef(-Infinity);
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (
      (event.key === "Enter" || event.key === " ") &&
      (event.repeat || event.timeStamp - chosenAt.current < 400)
    )
      event.preventDefault();
  };

  const open = (next: Picking) => {
    setMessage(null);
    setPicking(next);
  };
  // A removal moves the next item under the pointer, so it is a step too.
  const held = allGroups.reduce(
    (sum, group) => sum + buildEntries(build, group.field).length,
    0,
  );
  const settled = useSettled(picking ? "picker" : `board ${held}`);
  const pointsLabel = pointsName(props.lightShadow);
  const recorded = useRecordedPoints();
  const collection = (
    <Link
      href="/"
      className="rounded-sm font-medium text-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
    >
      My Collection
    </Link>
  );
  const slotProps = {
    points: props.points,
    pointsLabel,
    build,
    writable,
    lookup,
    onPick: (group: Group, replacing?: EquipmentReference, at?: number) =>
      open({ group, replacing, at }),
    onPickOre: (index: number) => {
      const grasta = build?.grastas?.[index];
      if (grasta)
        open({
          group: oreOfGrasta,
          oreOf: { index, grasta },
          ore: grasta.ore,
        });
    },
    onRemove: (group: Group, entry: EquipmentReference, at: number) => {
      chosenAt.current = performance.now();
      void removeEntry(group, entry, at).then(() => focusGroup(group.field));
    },
  };

  if (picking)
    return (
      <div ref={board} className="flex grow flex-col">
        <SlotPicker
          key={`${picking.group.field}:${picking.replacing ? "r" : "n"}:${picking.oreOf?.index ?? "-"}`}
          picking={picking}
          catalog={query}
          {...props}
          onLate={report}
          onClose={(chosen) => {
            if (chosen) chosenAt.current = performance.now();
            setPicking(null);
            focusGroup(picking.oreOf ? "grastas" : picking.group.field);
          }}
        />
      </div>
    );

  return (
    <div
      ref={board}
      onMouseDownCapture={settled}
      onClickCapture={settled}
      onKeyDownCapture={onKeyDownCapture}
      className="flex grow flex-col gap-4"
    >
      {/* In sight wherever the board is scrolled to. The offsets take back the dialog's own top padding. */}
      {message && (
        <p
          role="alert"
          className="sticky -top-2 z-10 m-0 rounded-md border border-border-control bg-surface px-3 py-2 font-sans text-[14px] text-text sm:-top-7"
        >
          {message}
        </p>
      )}
      <ul
        aria-label="What this character can equip"
        className="m-0 flex list-none flex-wrap gap-2 p-0 font-sans text-[13px] text-text-2"
      >
        <li className="inline-flex items-center gap-1.5 rounded-md border border-border bg-canvas px-2.5 py-1">
          <WeaponIcon weapon={props.weaponType} size={13} />
          Weapon:{" "}
          {props.weaponType ? weaponName(props.weaponType) : "not recorded"}
        </li>
        <li className="rounded-md border border-border bg-canvas px-2.5 py-1">
          Armor:{" "}
          {props.armorType
            ? props.armorType[0]!.toUpperCase() + props.armorType.slice(1)
            : "not recorded"}
        </li>
        <li className="rounded-md border border-border bg-canvas px-2.5 py-1">
          {pointsLabel}: {props.points ?? "not known"}
        </li>
      </ul>
      <p className="m-0 font-sans text-[13px] text-text-2">
        Tap a slot to choose from the catalog or type a name. Each Grasta can
        carry an ore; the special Grasta cannot.{" "}
        {props.points === undefined ? (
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
          slotLocked(200, props.points) && (
            <>Locked slots follow the points recorded in {collection}.</>
          )
        )}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <SlotGroup group={weapon} {...slotProps} />
        <SlotGroup group={armor} {...slotProps} />
      </div>
      <SlotGroup group={badges} columns={2} {...slotProps} />
      <div className="flex flex-col gap-4 rounded-md border border-border bg-canvas p-3">
        <SlotGroup group={grastas} columns={2} {...slotProps} />
        <SlotGroup group={special} {...slotProps} />
      </div>
      {buildEntries(build, "ores").length > 0 && (
        <SlotGroup group={legacyOres} {...slotProps} />
      )}
    </div>
  );
}

/**
 * The build in the seat console is one summary row. The slots live in a dialog that follows the game's Change Equipment
 * screen: the board first, and a list of items in place of the board when a slot is tapped.
 */
export function BuildBoard<Token>(props: BuildBoardProps<Token>) {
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
          <EquipmentPanel {...props} />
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

function SlotGroup({
  group,
  columns,
  points,
  pointsLabel,
  build,
  writable,
  lookup,
  onPick,
  onPickOre,
  onRemove,
}: {
  group: Group;
  columns?: 2;
  points: number | undefined;
  pointsLabel: string;
  build: Build | undefined;
  writable: boolean;
  lookup: Map<string, Entry>;
  onPick: (group: Group, replacing?: EquipmentReference, at?: number) => void;
  onPickOre: (index: number) => void;
  onRemove: (group: Group, entry: EquipmentReference, at: number) => void;
}) {
  const entries = buildEntries(build, group.field);
  const empty = Math.max(group.slots - entries.length, 0);
  const titleOf = (entry: EquipmentReference) =>
    entry.kind === "user-defined"
      ? entry.name
      : (lookup.get(`${entry.domain}:${entry.id}`)?.name ?? entry.id);
  return (
    <div data-slots={group.field} className="flex min-w-0 flex-col gap-2">
      <h4 className="m-0 flex items-center gap-2 border-b border-border pb-1.5 font-serif text-[13px] font-medium text-text-2">
        <group.Icon size={14} aria-hidden />
        {group.label}
        {group.slots > 0 && (
          <span className="ms-auto font-sans tabular-nums">
            {Math.min(entries.length, group.slots)}/{group.slots}
          </span>
        )}
      </h4>
      <ul
        className={cn(
          "m-0 grid list-none gap-2 p-0",
          columns === 2 || group.slots === 0
            ? "grid-cols-1 sm:grid-cols-2"
            : "grid-cols-1",
        )}
      >
        {entries.map((entry, index) => {
          const info =
            entry.kind === "catalog"
              ? lookup.get(`${entry.domain}:${entry.id}`)
              : undefined;
          const title = titleOf(entry);
          // Saved before the points were checked, or copied from a team. It can be removed, not changed.
          const need = slotNeed(group, index);
          const locked = slotLocked(need, points);
          // What needs the points is dimmed; why it is off is not.
          const dimmed = locked && "opacity-60";
          // Several with one name are told apart by their slot.
          const which = entries.some(
            (other, at) => at !== index && titleOf(other) === title,
          )
            ? `, slot ${index + 1}`
            : "";
          return (
            <li
              key={`${index}:${entry.kind === "catalog" ? entry.id : entry.name}`}
              className={cn(
                "relative",
                // A Grasta and its ore read as one card: the ore row is the foot of the Grasta, and it grows so
                // two cards side by side end at the same line.
                group.field === "grastas" &&
                  "ef-field flex flex-col overflow-hidden rounded-sm border border-border-control bg-surface",
              )}
            >
              <button
                type="button"
                disabled={!writable || locked}
                onClick={() => onPick(group, entry, index)}
                aria-label={`${group.label} ${index + 1}: ${title}. ${locked ? `Locked, needs ${need} ${pointsLabel}` : "Change"}`}
                className={cn(
                  "flex min-h-[76px] w-full items-center gap-3 bg-surface py-2 pl-3 pr-12 text-left hover:bg-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
                  !locked && "disabled:opacity-60",
                  group.field === "grastas"
                    ? "rounded-none"
                    : "ef-field rounded-sm border border-border-control",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-10 shrink-0 place-items-center rounded-md border border-border bg-surface-2 text-text-2",
                    dimmed,
                  )}
                >
                  {group.field === "weapon" && info?.type ? (
                    <WeaponIcon weapon={info.type} size={20} />
                  ) : group.field === "badges" ? (
                    <BadgeMark category={info?.category} />
                  ) : group.field === "grastas" || group.field === "special" ? (
                    <GrastaMark category={info?.category} />
                  ) : (
                    <group.Icon size={18} aria-hidden />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "line-clamp-2 block font-serif text-[16px] leading-snug text-text",
                      dimmed,
                    )}
                  >
                    {title}
                  </span>
                  <span className={cn("mt-1 flex flex-wrap gap-1", dimmed)}>
                    {entry.kind === "user-defined" ? (
                      <Chip>Typed name</Chip>
                    ) : group.field === "badges" ? (
                      <span className="line-clamp-2 block font-sans text-[13px] leading-snug text-text-2">
                        {info?.detail ?? "Catalog"}
                      </span>
                    ) : (
                      (info?.detail
                        ? info.detail.split(" · ")
                        : ["Catalog"]
                      ).map((part) => <Chip key={part}>{part}</Chip>)
                    )}
                  </span>
                  {locked && (
                    <span className="mt-1 flex items-center gap-1.5 font-sans text-[13px] text-text">
                      <Lock size={13} aria-hidden="true" className="shrink-0" />
                      Needs {need} {pointsLabel}
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                disabled={!writable}
                aria-label={`Remove ${title} from ${group.label}${which}`}
                onClick={() => onRemove(group, entry, index)}
                className="absolute right-0.5 top-0.5 grid size-11 place-items-center rounded-md text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
              >
                <X size={16} aria-hidden="true" />
              </button>
              {group.field === "grastas" && (
                <OreRow
                  index={index}
                  title={`${title}${which}`}
                  ore={build?.grastas?.[index]?.ore}
                  lookup={lookup}
                  writable={writable}
                  locked={locked}
                  onPick={onPickOre}
                />
              )}
            </li>
          );
        })}
        {Array.from({ length: empty }, (_, index) => {
          const need = slotNeed(group, entries.length + index);
          return slotLocked(need, points) ? (
            <li
              key={`locked-${index}`}
              className={
                group.field === "grastas" ? "flex flex-col" : undefined
              }
            >
              <div className="flex min-h-[76px] w-full flex-1 flex-col items-center justify-center gap-0.5 rounded-md border border-border bg-surface-2 px-3 text-center text-text-2">
                <span className="flex items-center gap-2 font-sans text-[14px]">
                  <Lock size={16} aria-hidden="true" />
                  Reach {need} {pointsLabel}
                </span>
                <span className="font-sans text-[12.5px]">
                  {points === undefined
                    ? "Points not known yet"
                    : `${points} recorded · ${need - points} more needed`}
                </span>
              </div>
            </li>
          ) : group.field === "grastas" ? (
            <li
              key={`empty-${index}`}
              className="flex flex-col overflow-hidden rounded-md border border-dashed border-border-control text-text-2"
            >
              <button
                type="button"
                disabled={!writable}
                onClick={() => onPick(group)}
                aria-label={`Add ${group.noun}, slot ${entries.length + index + 1}`}
                className="flex min-h-[76px] w-full flex-col items-center justify-center gap-1 px-3 hover:bg-secondary hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
              >
                <Plus size={22} aria-hidden="true" />
              </button>
              <span
                aria-hidden="true"
                className="flex min-h-11 flex-1 items-center border-t border-dashed border-border-control px-3 font-sans text-[13px] text-text-3"
              >
                Its ore goes here
              </span>
            </li>
          ) : (
            <li key={`empty-${index}`}>
              <button
                type="button"
                disabled={!writable}
                onClick={() => onPick(group)}
                aria-label={`Add ${group.noun}, slot ${entries.length + index + 1}`}
                className={cn(
                  "flex min-h-[76px] w-full flex-col items-center justify-center gap-1 rounded-md px-3 border border-dashed border-border-control text-text-2",
                  "hover:border-gold-ink hover:bg-secondary hover:text-text focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50",
                )}
              >
                <Plus size={22} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The ore of one Grasta. No ore, Dormant Ore and an effect ore are three different states, so none is a default. */
function OreRow({
  index,
  title,
  ore,
  lookup,
  writable,
  locked,
  onPick,
}: {
  index: number;
  title: string;
  ore:
    | { kind: "catalog"; id: string }
    | { kind: "user-defined"; name: string }
    | undefined;
  lookup: Map<string, Entry>;
  writable: boolean;
  /** Its Grasta sits in a slot the points do not open. */
  locked: boolean;
  onPick: (index: number) => void;
}) {
  const info =
    ore?.kind === "catalog" ? lookup.get(`ores:${ore.id}`) : undefined;
  const label = !ore
    ? "No ore"
    : ore.kind === "user-defined"
      ? ore.name
      : (info?.name ?? ore.id);
  return (
    <button
      type="button"
      disabled={!writable || locked}
      onClick={() => onPick(index)}
      aria-label={`Ore for ${title}: ${label}. ${locked ? "Locked" : "Change"}`}
      className="flex min-h-11 w-full flex-1 items-center gap-2.5 rounded-none border-t border-border bg-surface-2 px-3 py-2 text-left font-serif text-[14px] hover:bg-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
    >
      {ore ? (
        <OreMark
          id={ore.kind === "catalog" ? ore.id : undefined}
          className="shrink-0 text-text-2"
        />
      ) : (
        <Plus size={16} aria-hidden="true" className="shrink-0 text-text-2" />
      )}
      <span className="min-w-0 flex-1">
        <span
          className={cn("block truncate", ore ? "text-text" : "text-text-2")}
        >
          {label}
        </span>
        {info?.detail && (
          <span className="line-clamp-2 block font-sans text-[12.5px] leading-snug text-text-2">
            {info.detail}
          </span>
        )}
      </span>
      {ore?.kind === "user-defined" && <Chip>Typed name</Chip>}
    </button>
  );
}

function Chip({ children }: { children: string }) {
  return (
    <span className="rounded-sm border border-border bg-surface-2 px-1.5 font-sans text-[12px] leading-5 text-text-2">
      {children}
    </span>
  );
}
