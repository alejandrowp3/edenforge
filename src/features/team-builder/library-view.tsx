"use client";

import { useMemo, useState } from "react";
import { Copy, Download, FolderOpen, Plus, Trash2 } from "lucide-react";
import { crestBackground } from "../../components/codex/portrait";
import { Button } from "../../components/ui/button";
import { SearchField, FilterChip } from "../../components/ui/fields";
import { Badge } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import type { Catalog } from "../catalog/schema";
import { maxGuestTeams, type GuestTeamEntry } from "./library";
import { elementOf } from "./present";
import { sidekickName } from "./sidekicks";

const none = "No purpose";

function Strip({
  entry,
  catalog,
}: {
  entry: GuestTeamEntry;
  catalog: Catalog;
}) {
  const forms = useMemo(
    () => new Map(catalog.forms.map((form) => [form.id, form])),
    [catalog],
  );
  return (
    <ol aria-hidden="true" className="m-0 flex list-none gap-1.5 p-0">
      {entry.team.slots.map((slot, index) => {
        const form = slot.assignment
          ? forms.get(slot.assignment.formId)
          : undefined;
        return (
          <li
            key={index}
            className={cn(
              "grid aspect-[4/5] w-9 place-items-center rounded-sm border font-serif text-[15px] text-text-2",
              slot.assignment
                ? "border-border-deco"
                : "border-dashed border-border-control",
              index === 4 && "ml-2",
            )}
            style={{
              background: form ? crestBackground(elementOf(form)) : undefined,
            }}
          >
            {slot.assignment ? (form ? form.name.charAt(0) : "?") : ""}
          </li>
        );
      })}
    </ol>
  );
}

export function TeamLibrary({
  teams,
  selectedId,
  catalog,
  writable,
  onOpen,
  onCreate,
  onDuplicate,
  onDelete,
  onExport,
  cloud = false,
}: {
  teams: readonly GuestTeamEntry[];
  selectedId: string | null;
  catalog: Catalog;
  writable: boolean;
  onOpen: (entry: GuestTeamEntry) => void;
  onCreate: () => void;
  onDuplicate: (entry: GuestTeamEntry) => void;
  onDelete: (entry: GuestTeamEntry) => void;
  onExport?: () => void;
  cloud?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [purposes, setPurposes] = useState<ReadonlySet<string>>(new Set());
  const available = useMemo(() => {
    const set = new Set(teams.map(({ team }) => team.purpose ?? none));
    return [...set].sort((a, b) => a.localeCompare(b, "en"));
  }, [teams]);
  const term = search.trim().toLocaleLowerCase("en");
  const shown = teams.filter(({ team }) => {
    if (purposes.size && !purposes.has(team.purpose ?? none)) return false;
    return (
      !term ||
      `${team.name} ${team.purpose ?? ""} ${team.strategyNotes ?? ""}`
        .toLocaleLowerCase("en")
        .includes(term)
    );
  });

  return (
    <section aria-labelledby="library-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            {cloud ? "Cloud" : "On this device"}
          </p>
          <h2 id="library-title" className="font-serif text-h1">
            Expeditions
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {onExport && (
            <Button
              icon={<Download size={16} aria-hidden="true" />}
              onClick={onExport}
            >
              Back up
            </Button>
          )}
          <Button
            variant="primary"
            disabled={!writable || teams.length >= maxGuestTeams}
            onClick={onCreate}
            icon={<Plus size={16} aria-hidden="true" />}
          >
            New team
          </Button>
        </div>
      </div>
      {teams.length >= maxGuestTeams && (
        <p role="status" className="font-sans text-[13.5px] text-warning">
          {cloud ? "Cloud teams holds" : "This device holds"} up to{" "}
          {maxGuestTeams} teams. Delete one to add another.
        </p>
      )}
      <div className="flex flex-col gap-2.5">
        <SearchField
          label="Search teams"
          placeholder="Search teams, purposes and notes"
          value={search}
          onChange={setSearch}
        />
        {available.length > 1 && (
          <div
            role="group"
            aria-label="Purpose"
            className="flex flex-wrap gap-1.5"
          >
            {available.map((purpose) => (
              <FilterChip
                key={purpose}
                check
                pressed={purposes.has(purpose)}
                onClick={() => {
                  const next = new Set(purposes);
                  if (!next.delete(purpose)) next.add(purpose);
                  setPurposes(next);
                }}
              >
                {purpose}
              </FilterChip>
            ))}
          </div>
        )}
      </div>
      <p role="status" className="font-sans text-[13px] text-text-2">
        {shown.length} of {teams.length} {teams.length === 1 ? "team" : "teams"}
      </p>
      {shown.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border-control p-6 text-center font-sans text-[14px] text-text-2">
          <p>No team matches.</p>
          <Button
            className="mt-3"
            onClick={() => {
              setSearch("");
              setPurposes(new Set());
            }}
          >
            Clear search and filters
          </Button>
        </div>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr))]">
          {shown.map((entry) => {
            const { team } = entry;
            const front = team.slots
              .slice(0, 4)
              .filter((s) => s.assignment).length;
            const reserve = team.slots
              .slice(4)
              .filter((s) => s.assignment).length;
            const selected = team.id === selectedId;
            const sidekicks = [team.sidekicks.main, team.sidekicks.sub]
              .map(sidekickName)
              .filter(Boolean);
            return (
              <li
                key={team.id}
                className={cn(
                  "flex min-w-0 flex-col gap-3 rounded-lg border bg-surface p-4",
                  selected ? "border-selected-border" : "border-border",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 font-serif text-[20px] leading-[1.15] [overflow-wrap:anywhere]">
                    {team.name}
                  </h3>
                  {team.purpose && (
                    <Badge tone="outline">{team.purpose.toUpperCase()}</Badge>
                  )}
                </div>
                <Strip entry={entry} catalog={catalog} />
                <p className="font-sans text-[13px] text-text-2">
                  {front} of 4 frontline · {reserve} of 2 reserve
                  {sidekicks.length > 0 && ` · ${sidekicks.join(" / ")}`}
                </p>
                {team.strategyNotes && (
                  <p className="line-clamp-2 font-sans text-[13px] text-text-3 [overflow-wrap:anywhere]">
                    {team.strategyNotes}
                  </p>
                )}
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button
                    variant={selected ? "secondary" : "primary"}
                    onClick={() => onOpen(entry)}
                    aria-label={`Open ${team.name}`}
                    icon={<FolderOpen size={16} aria-hidden="true" />}
                  >
                    Open
                  </Button>
                  <Button
                    disabled={!writable || teams.length >= maxGuestTeams}
                    onClick={() => onDuplicate(entry)}
                    aria-label={`Duplicate ${team.name}`}
                    icon={<Copy size={16} aria-hidden="true" />}
                  >
                    Duplicate
                  </Button>
                  <Button
                    variant="tertiary"
                    disabled={!writable}
                    onClick={() => onDelete(entry)}
                    aria-label={`Delete ${team.name}`}
                    icon={<Trash2 size={16} aria-hidden="true" />}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
