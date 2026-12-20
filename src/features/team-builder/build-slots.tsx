"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
} from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  ArrowLeft,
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
import { BadgeMark, GrastaMark, OreMark } from "./equipment-icons";
import type { EquipmentCatalog } from "../catalog/equipment";
import { equipmentQuery } from "../catalog/equipment-query";
import {
  buildEntries,
  typedLines,
  type Build,
  type OreEdit,
  type BuildField,
  type EquipmentReference,
} from "./build";
import {
  badgeFilters,
  describe,
  equippableBy,
  slotLocked,
  domainOf,
  oresFirst,
  regularGrastas,
  specialGrastas,
  type Entry,
  type PickDomain,
} from "./equipment-entries";
import type { TeamResult } from "./runtime";

type Edit =
  | { add: { domain: PickDomain; id: string }; catalogVersion: string }
  | { remove: string };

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
  /** Light or Shadow points recorded for the character. Some slots stay locked until it reaches their threshold. */
  points?: number;
  build: Build | undefined;
  writable: boolean;
  begin: () => Token;
  onBuild: (
    field: BuildField,
    value: string,
    token: Token,
  ) => Promise<TeamResult>;
  onBuildCatalog: (
    field: BuildField,
    edit: Edit,
    token: Token,
  ) => Promise<TeamResult>;
  /** Set, replace or clear (null) the ore of the Grasta at this position in the list. */
  onGrastaOre: (
    index: number,
    edit: OreEdit,
    token: Token,
  ) => Promise<TeamResult>;
};

type Group = {
  field: BuildField;
  label: string;
  noun: string;
  Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  /**
   * How many slots the game shows for this field, as laid out on its Change Equipment screen. Empty slots are drawn up
   * to this number; a build that holds more keeps showing them. A field with 0 slots is a plain row with an add button.
   */
  slots: number;
  /** Points needed to unlock each slot, by slot number. A missing entry means unlocked. */
  unlocks?: number[];
  /** A new pick replaces the one in the slot (a weapon) instead of taking the next slot. */
  single?: boolean;
  /** The picker lists everything at once instead of waiting for a search. */
  browse?: boolean;
  /** Entries that are kept readable but no longer added to. */
  legacy?: boolean;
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
const badges: Group = {
  field: "badges",
  label: "Badges",
  noun: "badge",
  Icon: Medal,
  slots: 2,
  unlocks: [0, 120],
  browse: true,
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
  browse: true,
};
/** The ore of one Grasta. It is not a list in the build; the picker edits the ore of the Grasta that opened it. */
const oreOfGrasta: Group = {
  field: "ores",
  label: "Ores",
  noun: "ore",
  Icon: Gem,
  slots: 0,
  browse: true,
};
/** Ores recorded before an ore belonged to a Grasta. They stay visible so they can be removed. */
const legacyOres: Group = { ...oreOfGrasta, legacy: true, browse: false };
const allGroups = [weapon, armor, badges, grastas, special, legacyOres];

/** True when the build holds a catalog reference anywhere, including the ore of a Grasta. */
function hasCatalogItems(build: Build | undefined) {
  return (
    allGroups.some((g) =>
      buildEntries(build, g.field).some((e) => e.kind === "catalog"),
    ) || !!build?.grastas?.some((g) => g.ore?.kind === "catalog")
  );
}

const maxResults = 30;
const browseLimit = 200;

type Picking = {
  group: Group;
  replacing?: EquipmentReference;
  /** Picking the ore of the Grasta at this position. */
  oreOf?: number;
  hadOre?: boolean;
};

/**
 * What the character carries, laid out like the game's Change Equipment screen: one weapon, one armor, two badges and
 * four Grasta slots. Tap a slot to search the catalog or type a name; tap the cross to clear it. Ores and badges have
 * no catalog yet, so their picker only takes a typed name. The catalog is fetched when the build already holds catalog
 * items, or when a picker opens.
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

  async function removeEntry(
    group: Group,
    entry: EquipmentReference,
  ): Promise<TeamResult> {
    const result =
      entry.kind === "catalog"
        ? await props.onBuildCatalog(
            group.field,
            { remove: entry.id },
            props.begin(),
          )
        : await props.onBuild(
            group.field,
            typedLines(build, group.field)
              .split("\n")
              .filter((line) => line !== entry.name)
              .join("\n"),
            props.begin(),
          );
    if (result.status !== "saved" && "message" in result && result.message)
      setMessage(result.message);
    else setMessage(null);
    return result;
  }

  // The button that opened the dialog or was cleared may be gone; land on the group instead of the page.
  const board = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<{ field: BuildField } | null>(
    null,
  );
  const focusGroup = (field: BuildField) => setFocusTarget({ field });
  useEffect(() => {
    if (!focusTarget) return;
    board.current
      ?.querySelector<HTMLElement>(`[data-slots="${focusTarget.field}"] button`)
      ?.focus();
  }, [focusTarget]);

  const slotProps = {
    points: props.points,
    build,
    writable,
    lookup,
    onPick: (group: Group, replacing?: EquipmentReference) =>
      setPicking({ group, replacing }),
    onPickOre: (index: number, hadOre: boolean) =>
      setPicking({ group: oreOfGrasta, oreOf: index, hadOre }),
    onRemove: (group: Group, entry: EquipmentReference) =>
      void removeEntry(group, entry).then(() => focusGroup(group.field)),
  };

  if (picking)
    return (
      <div ref={board}>
        <SlotPicker
          key={`${picking.group.field}:${picking.replacing ? "r" : "n"}:${picking.oreOf ?? "-"}`}
          picking={picking}
          catalog={query}
          {...props}
          onRemoveOld={removeEntry}
          onClose={() => {
            const field = picking.group.field;
            setPicking(null);
            focusGroup(field);
          }}
        />
      </div>
    );

  return (
    <div ref={board} className="flex flex-col gap-4">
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
          Light or Shadow:{" "}
          {props.points === undefined
            ? "not recorded"
            : `${props.points} points`}
        </li>
      </ul>
      <p className="m-0 font-sans text-[13px] text-text-2">
        Tap a slot to search the catalog or type a name. Each Grasta can carry
        an ore; the special Grasta cannot.
        {props.points === undefined &&
          " Without recorded Light or Shadow points, the second badge and the fourth Grasta stay locked."}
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
      {message && (
        <p role="alert" className="m-0 font-sans text-[13.5px] text-text-2">
          {message}
        </p>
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
    <section
      aria-label={`Build for ${name}`}
      className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 font-sans text-[15px] font-semibold text-text">
            Build for {name}
          </h3>
          <p className="m-0 mt-1 font-sans text-[13px] text-text-2">
            Weapon, armor, badges, Grastas and their ores. Shared with the team.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={() => setOpen(true)}
          icon={<Sword size={16} aria-hidden="true" />}
        >
          Equipment
        </Button>
      </div>
      <dl className="m-0 grid gap-x-4 gap-y-1 font-sans text-[14px] [grid-template-columns:repeat(auto-fill,minmax(min(200px,100%),1fr))]">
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
      {open && (
        <Dialog
          title={`Equipment for ${name}`}
          serif={false}
          wide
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
          "m-0 truncate",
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
  build: Build | undefined;
  writable: boolean;
  lookup: Map<string, Entry>;
  onPick: (group: Group, replacing?: EquipmentReference) => void;
  onPickOre: (index: number, hadOre: boolean) => void;
  onRemove: (group: Group, entry: EquipmentReference) => void;
}) {
  const entries = buildEntries(build, group.field);
  const empty = Math.max(group.slots - entries.length, 0);
  // A plain row always ends with an add button, unless it only keeps old entries readable.
  const trailing = group.slots === 0 && !group.legacy ? 1 : 0;
  return (
    <div data-slots={group.field} className="flex min-w-0 flex-col gap-2">
      <h4 className="m-0 flex items-center gap-2 border-b border-border pb-1.5 font-sans text-[13px] font-medium text-text-2">
        <group.Icon size={14} aria-hidden />
        {group.label}
        {group.slots > 0 && (
          <span className="ms-auto font-normal tabular-nums">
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
          const title =
            entry.kind === "user-defined"
              ? entry.name
              : (info?.name ?? entry.id);
          return (
            <li
              key={entry.kind === "catalog" ? entry.id : `t:${entry.name}`}
              className={cn(
                "relative",
                // A Grasta and its ore read as one card: the ore row is the foot of the Grasta, and it grows so
                // two cards side by side end at the same line.
                group.field === "grastas" &&
                  "flex flex-col overflow-hidden rounded-md border border-border-control bg-surface",
              )}
            >
              <button
                type="button"
                disabled={!writable}
                onClick={() => onPick(group, entry)}
                aria-label={`${group.label} ${index + 1}: ${title}. Change`}
                className={cn(
                  "flex min-h-[76px] w-full items-center gap-3 bg-surface py-2 pl-3 pr-12 text-left hover:bg-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-60",
                  group.field === "grastas"
                    ? "rounded-none"
                    : "rounded-md border border-border-control",
                )}
              >
                <span
                  aria-hidden="true"
                  className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-surface-2 text-text-2"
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
                  <span className="line-clamp-2 block font-serif text-[16px] leading-snug text-text">
                    {title}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    {entry.kind === "user-defined" ? (
                      <Chip>Typed name</Chip>
                    ) : group.field === "badges" ? (
                      <span className="line-clamp-2 block text-[13px] leading-snug text-text-2">
                        {info?.detail ?? "Catalog"}
                      </span>
                    ) : (
                      (info?.detail
                        ? info.detail.split(" · ")
                        : ["Catalog"]
                      ).map((part) => <Chip key={part}>{part}</Chip>)
                    )}
                  </span>
                </span>
              </button>
              <button
                type="button"
                disabled={!writable}
                aria-label={`Remove ${title} from ${group.label}`}
                onClick={() => onRemove(group, entry)}
                className="absolute right-0.5 top-0.5 grid size-11 place-items-center rounded-md text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
              >
                <X size={16} aria-hidden="true" />
              </button>
              {group.field === "grastas" && (
                <OreRow
                  index={index}
                  title={title}
                  ore={build?.grastas?.[index]?.ore}
                  lookup={lookup}
                  writable={writable}
                  onPick={onPickOre}
                />
              )}
            </li>
          );
        })}
        {Array.from({ length: empty + trailing }, (_, index) => {
          const need = group.unlocks?.[entries.length + index] ?? 0;
          const locked = slotLocked(need, points);
          return locked ? (
            <li
              key={`locked-${index}`}
              className={
                group.field === "grastas" ? "flex flex-col" : undefined
              }
            >
              <div className="flex min-h-[76px] w-full flex-1 flex-col items-center justify-center gap-0.5 rounded-md border border-border bg-surface-2 px-3 text-center text-text-2">
                <span className="flex items-center gap-2 font-sans text-[14px]">
                  <Lock size={16} aria-hidden="true" />
                  Reach {need}
                </span>
                <span className="font-sans text-[12px]">
                  {points === undefined
                    ? "Light or Shadow points not recorded"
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
                className="flex min-h-[76px] w-full items-center justify-center hover:bg-secondary hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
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
                aria-label={
                  group.slots
                    ? `Add ${group.noun}, slot ${entries.length + index + 1}`
                    : `Add ${group.noun}`
                }
                className={cn(
                  "flex min-h-[76px] w-full items-center justify-center gap-2 rounded-md border border-dashed border-border-control text-text-2",
                  "hover:border-gold-ink hover:bg-secondary hover:text-text focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50",
                )}
              >
                <Plus size={22} aria-hidden="true" />
                {group.slots === 0 && (
                  <span className="font-sans text-[14px]">
                    Add {group.noun}
                  </span>
                )}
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
  onPick: (index: number, hadOre: boolean) => void;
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
      disabled={!writable}
      onClick={() => onPick(index, !!ore)}
      aria-label={`Ore for ${title}: ${label}. Change`}
      className="flex min-h-11 w-full flex-1 items-center gap-2.5 rounded-none border-t border-border bg-surface-2 px-3 py-2 text-left font-sans text-[14px] hover:bg-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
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
          <span className="line-clamp-2 block text-[12.5px] leading-snug text-text-2">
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

function SlotPicker<Token>({
  name,
  weaponType,
  armorType,
  picking,
  catalog,
  build,
  begin,
  onBuild,
  onBuildCatalog,
  onGrastaOre,
  formId,
  onRemoveOld,
  onClose,
}: BuildBoardProps<Token> & {
  picking: Picking;
  catalog: UseQueryResult<EquipmentCatalog>;
  onRemoveOld: (group: Group, entry: EquipmentReference) => Promise<TeamResult>;
  onClose: () => void;
}) {
  const { group, replacing, oreOf, hadOre } = picking;
  const domain = domainOf[group.field];
  const [text, setText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [dropOld, setDropOld] = useState(false);
  const dropped = useRef(false);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  // The dialog moves focus to its close button when it opens; take it back for the search field.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!dropOld || !replacing || dropped.current) return;
    dropped.current = true;
    void onRemoveOld(group, replacing).then((result) => {
      if (result.status === "saved") onClose();
      else
        setMessage(
          "The new item was added, but the old one could not be removed. Remove it from its slot.",
        );
    });
    // Runs once per replacement, with the props of the render that follows the saved pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropOld]);
  const data = catalog.data;
  const limit =
    group.field === "weapon"
      ? weaponType
      : group.field === "armor"
        ? armorType
        : undefined;
  const [showAll, setShowAll] = useState(false);
  const [showSpecial, setShowSpecial] = useState(false);
  const [badgeFilter, setBadgeFilter] = useState<string | null>(null);
  const restricted = !!limit && !showAll;
  const entries = useMemo(() => {
    if (!data || !domain) return [];
    const all = describe(data, domain);
    if (group.field === "special") return specialGrastas(all, formId);
    if (group.field === "ores") return oresFirst(all);
    if (group.field === "badges")
      return badgeFilter ? all.filter((e) => e.category === badgeFilter) : all;
    if (group.field === "grastas" && !showSpecial) return regularGrastas(all);
    return equippableBy(all, restricted ? limit : undefined);
  }, [
    data,
    domain,
    restricted,
    limit,
    group.field,
    formId,
    showSpecial,
    badgeFilter,
  ]);
  const needle = text.trim().toLowerCase();
  const results = useMemo(() => {
    if (!needle && !restricted && !group.browse) return [];
    const searchesEffect = group.field === "ores" || group.field === "badges";
    // A Grasta can only be in the build once. An ore can sit in many Grastas, so none is hidden.
    const taken = new Set(
      oreOf !== undefined || group.single
        ? []
        : buildEntries(build, group.field).flatMap((e) =>
            e.kind === "catalog" ? [e.id] : [],
          ),
    );
    return entries
      .filter(
        (entry) =>
          !taken.has(entry.id) &&
          (entry.name.toLowerCase().includes(needle) ||
            (searchesEffect && entry.detail.toLowerCase().includes(needle))),
      )
      .slice(0, needle ? maxResults : browseLimit);
  }, [
    entries,
    needle,
    build,
    group.field,
    group.browse,
    group.single,
    oreOf,
    restricted,
  ]);

  async function finish(result: TeamResult, replaced = false) {
    if (result.status !== "saved" && "message" in result && result.message) {
      setMessage(result.message);
      return;
    }
    // A weapon is replaced by the pick itself. Other fields drop the item the pick stands in for, but only after this
    // render: the edit above made the snapshot held by an earlier render stale.
    if (replacing && !group.single && !replaced && oreOf === undefined) {
      setDropOld(true);
      return;
    }
    onClose();
  }

  async function pick(entry: Entry) {
    if (!domain || !data) return;
    if (oreOf !== undefined) {
      await finish(
        await onGrastaOre(
          oreOf,
          { add: { id: entry.id }, catalogVersion: data.version },
          begin(),
        ),
      );
      return;
    }
    await finish(
      await onBuildCatalog(
        group.field,
        { add: { domain, id: entry.id }, catalogVersion: data.version },
        begin(),
      ),
    );
  }

  async function clearOre() {
    if (oreOf === undefined) return;
    await finish(await onGrastaOre(oreOf, null, begin()));
  }

  async function typed(event?: FormEvent) {
    event?.preventDefault();
    const name = text.trim();
    if (!name) return;
    if (oreOf !== undefined) {
      await finish(await onGrastaOre(oreOf, { typed: name }, begin()));
      return;
    }
    const lines = typedLines(build, group.field);
    if (lines.split("\n").includes(name)) {
      setMessage(`${name} is already in this build.`);
      return;
    }
    // A typed name that stands in for another typed name is one edit, so the old line cannot come back.
    const swap = replacing?.kind === "user-defined" && !group.single;
    const value =
      group.single || !lines
        ? name
        : swap
          ? lines
              .split("\n")
              .map((line) => (line === replacing.name ? name : line))
              .join("\n")
          : `${lines}\n${name}`;
    await finish(await onBuild(group.field, value, begin()), swap);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onClose}
          className="flex h-11 items-center gap-1 rounded-md px-2 font-sans text-[14px] text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Equipment
        </button>
        <h3 className="m-0 font-sans text-[17px] font-semibold text-text">
          {oreOf !== undefined
            ? hadOre
              ? "Change ore"
              : "Choose ore"
            : replacing
              ? `Change ${group.noun}`
              : `Choose ${group.noun}`}
        </h3>
      </div>
      <form onSubmit={typed} className="flex min-h-0 flex-col gap-3">
        <label htmlFor={inputId} className="sr-only">
          {domain
            ? `Search ${group.label.toLowerCase()}`
            : `Name of the ${group.noun}`}
        </label>
        <input
          id={inputId}
          ref={input}
          type="search"
          autoComplete="off"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={
            domain ? "Search by name" : `Type the ${group.noun}'s name`
          }
          className="h-12 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[16px] focus-visible:outline-2 focus-visible:outline-focus"
        />
        {oreOf !== undefined && hadOre && (
          <button
            type="button"
            onClick={() => void clearOre()}
            className="flex min-h-12 w-full items-center gap-2 rounded-md border border-border-control bg-surface px-3 text-left font-sans text-[15px] text-text hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
          >
            <X size={16} aria-hidden="true" />
            No ore
          </button>
        )}
        {group.field === "badges" && (
          <div
            role="group"
            aria-label="Badge type"
            className="flex flex-wrap gap-1.5"
          >
            {[{ value: null, label: "All" }, ...badgeFilters].map((filter) => (
              <button
                key={filter.label}
                type="button"
                aria-pressed={badgeFilter === filter.value}
                onClick={() => setBadgeFilter(filter.value)}
                className={cn(
                  "min-h-11 rounded-md border px-3 font-sans text-[14px] focus-visible:outline-2 focus-visible:outline-focus",
                  badgeFilter === filter.value
                    ? "border-gold-ink bg-secondary text-text"
                    : "border-border-control bg-surface text-text-2 hover:bg-secondary",
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
        )}
        {group.field === "special" && (
          <p className="m-0 font-sans text-[13.5px] text-text-2">
            {name}&apos;s own Valor Chant Grasta comes first, then the special
            Grastas any character can use.
          </p>
        )}
        {group.field === "grastas" && (
          <p className="m-0 font-sans text-[13.5px] text-text-2">
            {showSpecial
              ? "Showing every Grasta, including Valor Chant and special ones. "
              : "Valor Chant and special Grastas go in the special slot. "}
            <button
              type="button"
              onClick={() => setShowSpecial((value) => !value)}
              className="rounded-sm font-medium text-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
            >
              {showSpecial ? "Hide them" : "Show them here too"}
            </button>
          </p>
        )}
        {limit && (
          <p className="m-0 font-sans text-[13.5px] text-text-2">
            {restricted
              ? `Showing ${limit} only, the type ${name} equips. `
              : `Showing every type. ${name} equips ${limit}. `}
            <button
              type="button"
              onClick={() => setShowAll((value) => !value)}
              className="rounded-sm font-medium text-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
            >
              {restricted ? "Show all types" : `Show ${limit} only`}
            </button>
          </p>
        )}
        {domain && catalog.isPending && (
          <p role="status" className="m-0 font-sans text-[13.5px] text-text-2">
            Loading the catalog…
          </p>
        )}
        {domain && catalog.isError && (
          <p role="alert" className="m-0 font-sans text-[13.5px] text-text-2">
            The catalog could not be loaded. You can still type a name.
          </p>
        )}
        {!domain && (
          <p className="m-0 font-sans text-[13.5px] text-text-2">
            There is no catalog for {group.label.toLowerCase()} yet. Type the
            name and press Enter.
          </p>
        )}
        {message && (
          <p role="alert" className="m-0 font-sans text-[13.5px] text-text-2">
            {message}
          </p>
        )}
        {domain && data && !needle && !restricted && !group.browse && (
          <p className="m-0 font-sans text-[13.5px] text-text-2">
            Type part of a name to search{" "}
            {entries.length.toLocaleString("en-US")} {group.label.toLowerCase()}
            .
          </p>
        )}
        {domain && data && (needle || restricted || group.browse) && (
          <ul
            aria-label={`${group.label} results`}
            className="m-0 flex max-h-[min(50dvh,420px)] list-none flex-col gap-1 overflow-y-auto p-0"
          >
            {results.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => void pick(entry)}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md border border-border bg-surface px-3 text-left font-sans hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {domain === "ores" && (
                    <OreMark
                      id={entry.id}
                      size={18}
                      className="shrink-0 text-text-2"
                    />
                  )}
                  {domain === "badges" && (
                    <BadgeMark
                      category={entry.category}
                      className="shrink-0 text-text-2"
                    />
                  )}
                  {domain === "grastas" && (
                    <GrastaMark
                      category={entry.category}
                      className="shrink-0 text-text-2"
                    />
                  )}
                  <span className="min-w-0 flex-1 py-1.5">
                    <span className="block truncate text-[15px]">
                      {entry.name}
                      {entry.released === false ? " (unreleased)" : ""}
                    </span>
                    {entry.detail && (
                      <span
                        className={cn(
                          "block text-[13px] text-text-2",
                          domain === "ores" || domain === "badges"
                            ? "line-clamp-2"
                            : "truncate",
                        )}
                      >
                        {entry.detail}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
            {results.length === (needle ? maxResults : browseLimit) &&
              entries.length > results.length && (
                <li className="font-sans text-[13.5px] text-text-2">
                  Showing the first {results.length}. Type more of the name to
                  narrow it down.
                </li>
              )}
            {results.length === 0 && (
              <li className="font-sans text-[13.5px] text-text-2">
                Nothing in the catalog matches.
              </li>
            )}
          </ul>
        )}
        {text.trim() && (
          <button
            type="submit"
            className="flex min-h-12 w-full items-center gap-2 rounded-md border border-dashed border-border-control px-3 text-left font-sans text-[15px] text-text hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Plus size={16} aria-hidden="true" />
            <span className="min-w-0 truncate">
              {domain ? "Use" : "Add"} “{text.trim()}”
              {domain ? " as a typed name" : ""}
            </span>
          </button>
        )}
      </form>
    </div>
  );
}
