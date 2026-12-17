"use client";

import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { equipmentQuery } from "../catalog/equipment-query";
import type { EquipmentCatalog } from "../catalog/equipment";
import { catalogEntries, type Build, type BuildField } from "./build";
import type { TeamResult } from "./runtime";

type PickDomain = "grastas" | "weapons" | "armor";
const domainOf: Partial<Record<BuildField, PickDomain>> = {
  grastas: "grastas",
  weapon: "weapons",
  armor: "armor",
};
export const canPick = (field: BuildField) => field in domainOf;

type Entry = {
  id: string;
  name: string;
  detail: string;
  released?: boolean;
};

function describe(catalog: EquipmentCatalog, domain: PickDomain): Entry[] {
  if (domain === "weapons")
    return catalog.weapons.map((w) => ({
      id: w.id,
      name: w.name,
      released: w.released,
      detail: [
        w.weaponType,
        w.atk === undefined ? undefined : `ATK ${w.atk}`,
        w.matk === undefined ? undefined : `MATK ${w.matk}`,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  if (domain === "armor")
    return catalog.armor.map((a) => ({
      id: a.id,
      name: a.name,
      released: a.released,
      detail: [
        a.armorType,
        a.def === undefined ? undefined : `DEF ${a.def}`,
        a.mdef === undefined ? undefined : `MDEF ${a.mdef}`,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  return catalog.grastas.map((g) => ({
    id: g.id,
    name: g.name,
    released: g.released,
    detail: [
      g.category,
      g.tier === undefined ? undefined : `Tier ${g.tier}`,
      g.stats
        ?.map((s) => `${s.stat} ${s.value}${s.unit === "percent" ? "%" : ""}`)
        .join(", "),
    ]
      .filter(Boolean)
      .join(" · "),
  }));
}

const maxResults = 8;

/**
 * Pick real game items from the equipment catalog. The catalog is fetched when the player first searches. What it holds
 * comes from a community wiki and is marked as reported, not verified in the game.
 */
export function BuildPicker<Token>({
  field,
  label,
  build,
  disabled,
  begin,
  onEdit,
}: {
  field: BuildField;
  label: string;
  build: Build | undefined;
  disabled: boolean;
  begin: () => Token;
  onEdit: (
    field: BuildField,
    edit:
      | { add: { domain: PickDomain; id: string }; catalogVersion: string }
      | { remove: string },
    token: Token,
  ) => Promise<TeamResult>;
}) {
  const domain = domainOf[field];
  const [wanted, setWanted] = useState(false);
  const [text, setText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const id = useId();
  const query = useQuery({ ...equipmentQuery, enabled: wanted && !!domain });
  const entries = useMemo(
    () => (query.data && domain ? describe(query.data, domain) : []),
    [query.data, domain],
  );
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const picked = catalogEntries(build, field);
  const needle = text.trim().toLowerCase();
  const results = useMemo(() => {
    if (!needle) return [];
    const taken = new Set(picked.map((p) => p.id));
    return entries
      .filter(
        (entry) =>
          !taken.has(entry.id) && entry.name.toLowerCase().includes(needle),
      )
      .slice(0, maxResults);
  }, [entries, needle, picked]);
  if (!domain) return null;

  async function edit(change: Parameters<typeof onEdit>[1]): Promise<void> {
    setMessage(null);
    const result = await onEdit(field, change, begin());
    if (result.status !== "saved" && "message" in result && result.message)
      setMessage(result.message);
    else if ("add" in change) setText("");
  }

  return (
    <div className="flex flex-col gap-2">
      {picked.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {picked.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center gap-1 rounded-full border border-border-control bg-surface py-0.5 pl-3 pr-1 font-sans text-[14px]"
            >
              <span>{byId.get(entry.id)?.name ?? entry.id}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove ${byId.get(entry.id)?.name ?? entry.id} from ${label}`}
                onClick={() => void edit({ remove: entry.id })}
                className="grid size-8 place-items-center rounded-full text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor={id} className="font-sans text-[13.5px] text-text-2">
        Find {label.toLowerCase()} in the catalog
      </label>
      <input
        id={id}
        type="search"
        value={text}
        disabled={disabled}
        autoComplete="off"
        placeholder="Search by name"
        onFocus={() => setWanted(true)}
        onChange={(event) => setText(event.target.value)}
        className="h-11 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] focus-visible:outline-2 focus-visible:outline-focus"
      />
      {wanted && query.isPending && (
        <p role="status" className="font-sans text-[13.5px] text-text-2">
          Loading the catalog…
        </p>
      )}
      {query.isError && (
        <p role="alert" className="font-sans text-[13.5px] text-text-2">
          The catalog could not be loaded. You can still type names below.
        </p>
      )}
      {message && (
        <p role="alert" className="font-sans text-[13.5px] text-text-2">
          {message}
        </p>
      )}
      {needle && query.data && (
        <ul
          aria-label={`${label} results`}
          className="m-0 flex list-none flex-col gap-1 p-0"
        >
          {results.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void edit({
                    add: { domain: domain, id: entry.id },
                    catalogVersion: query.data.version,
                  })
                }
                className="flex min-h-11 w-full items-center gap-3 rounded-md border border-border bg-surface px-3 text-left font-sans hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
              >
                <Plus size={16} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">
                    {entry.name}
                    {entry.released === false ? " (unreleased)" : ""}
                  </span>
                  {entry.detail && (
                    <span className="block truncate text-[13px] text-text-2">
                      {entry.detail}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {results.length === 0 && (
            <li className="font-sans text-[13.5px] text-text-2">
              Nothing matches. You can type the name below instead.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
