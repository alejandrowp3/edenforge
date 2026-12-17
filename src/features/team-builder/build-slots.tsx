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
import { Gem, Hexagon, Medal, Plus, Shield, Sword, X } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { cn } from "../../lib/cn";
import type { EquipmentCatalog } from "../catalog/equipment";
import { equipmentQuery } from "../catalog/equipment-query";
import {
  buildEntries,
  typedLines,
  type Build,
  type BuildField,
  type EquipmentReference,
} from "./build";
import {
  describe,
  domainOf,
  type Entry,
  type PickDomain,
} from "./equipment-entries";
import type { TeamResult } from "./runtime";

type Edit =
  | { add: { domain: PickDomain; id: string }; catalogVersion: string }
  | { remove: string };

export type BuildBoardProps<Token> = {
  name: string;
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
};

type Group = {
  field: BuildField;
  label: string;
  noun: string;
  Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  /** One entry replaces the last (a weapon) or the list grows. */
  single: boolean;
};

const groups: Group[] = [
  {
    field: "weapon",
    label: "Weapon",
    noun: "weapon",
    Icon: Sword,
    single: true,
  },
  {
    field: "armor",
    label: "Armor",
    noun: "armor",
    Icon: Shield,
    single: false,
  },
  {
    field: "grastas",
    label: "Grastas",
    noun: "Grasta",
    Icon: Hexagon,
    single: false,
  },
  { field: "ores", label: "Ores", noun: "ore", Icon: Gem, single: false },
  {
    field: "badges",
    label: "Badges",
    noun: "badge",
    Icon: Medal,
    single: false,
  },
];

const maxResults = 30;

/**
 * What the character carries, as slots: tap an empty slot to search the catalog (or type a name), tap the cross to
 * clear one. Ores and badges have no catalog yet, so their picker only takes a typed name. The catalog is fetched when
 * the build already holds catalog items, or when a picker opens.
 */
export function BuildBoard<Token>(props: BuildBoardProps<Token>) {
  const { name, build, writable } = props;
  const [open, setOpen] = useState<Group | null>(null);
  const hasCatalog = groups.some((g) =>
    buildEntries(build, g.field).some((e) => e.kind === "catalog"),
  );
  const query = useQuery({
    ...equipmentQuery,
    enabled: hasCatalog || open !== null,
  });
  const lookup = useMemo(() => {
    const map = new Map<string, Entry>();
    if (query.data)
      for (const domain of ["grastas", "weapons", "armor"] as const)
        for (const entry of describe(query.data, domain))
          map.set(`${domain}:${entry.id}`, entry);
    return map;
  }, [query.data]);
  const [message, setMessage] = useState<string | null>(null);

  async function removeEntry(group: Group, entry: EquipmentReference) {
    setMessage(null);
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
  }

  return (
    <section
      aria-label={`Build for ${name}`}
      className="flex flex-col gap-4 rounded-md border border-border bg-surface-2 p-3"
    >
      <div className="flex flex-col gap-1">
        <h3 className="m-0 font-sans text-[15px] font-semibold text-text">
          Build for {name}
        </h3>
        <p className="m-0 font-sans text-[13px] text-text-2">
          Tap a slot to search the catalog or type a name. The build travels
          with the character and is shared with the team.
        </p>
      </div>
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(280px,100%),1fr))]">
        {groups.map((group) => {
          const entries = buildEntries(build, group.field);
          const showAdd = !group.single || entries.length === 0;
          return (
            <div key={group.field} className="flex flex-col gap-2">
              <h4 className="m-0 font-sans text-[13px] font-medium text-text-2">
                {group.label}
              </h4>
              <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                {entries.map((entry) => {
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
                      key={
                        entry.kind === "catalog" ? entry.id : `t:${entry.name}`
                      }
                      className="flex min-h-14 max-w-full items-center gap-2 rounded-md border border-border-control bg-surface py-1.5 pl-3 pr-1"
                    >
                      <group.Icon size={16} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-sans text-[15px] text-text">
                          {title}
                        </span>
                        <span className="block truncate font-sans text-[13px] text-text-2">
                          {entry.kind === "user-defined"
                            ? "Typed name"
                            : info?.detail || "Catalog"}
                        </span>
                      </span>
                      {group.single && (
                        <button
                          type="button"
                          disabled={!writable}
                          onClick={() => setOpen(group)}
                          className="h-9 rounded-md px-2 font-sans text-[13px] font-medium text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
                        >
                          Change
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!writable}
                        aria-label={`Remove ${title} from ${group.label}`}
                        onClick={() => void removeEntry(group, entry)}
                        className="grid size-11 shrink-0 place-items-center rounded-md text-text-2 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
                {showAdd && (
                  <li>
                    <button
                      type="button"
                      disabled={!writable}
                      onClick={() => setOpen(group)}
                      className={cn(
                        "flex min-h-14 items-center gap-2 rounded-md border border-dashed border-border-control px-3 font-sans text-[14px] text-text-2",
                        "hover:border-gold-ink hover:bg-secondary hover:text-text focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50",
                      )}
                    >
                      <Plus size={16} aria-hidden="true" />
                      {group.single
                        ? `Choose ${group.noun}`
                        : `Add ${group.noun}`}
                    </button>
                  </li>
                )}
              </ul>
            </div>
          );
        })}
      </div>
      {message && (
        <p role="alert" className="m-0 font-sans text-[13.5px] text-text-2">
          {message}
        </p>
      )}
      <p className="m-0 font-sans text-[13px] text-text-2">
        Catalog data comes from a community wiki and is not checked in the game
        yet.
      </p>
      {open && (
        <SlotPicker
          key={open.field}
          group={open}
          catalog={query}
          {...props}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function SlotPicker<Token>({
  group,
  build,
  catalog,
  begin,
  onBuild,
  onBuildCatalog,
  onClose,
}: BuildBoardProps<Token> & {
  group: Group;
  catalog: UseQueryResult<EquipmentCatalog>;
  onClose: () => void;
}) {
  const domain = domainOf[group.field];
  const [text, setText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  // The dialog moves focus to its close button when it opens; take it back for the search field.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const data = catalog.data;
  const entries = useMemo(
    () => (data && domain ? describe(data, domain) : []),
    [data, domain],
  );
  const taken = new Set(
    buildEntries(build, group.field).flatMap((e) =>
      e.kind === "catalog" ? [e.id] : [],
    ),
  );
  const needle = text.trim().toLowerCase();
  const results = useMemo(
    () =>
      needle
        ? entries
            .filter(
              (entry) =>
                !taken.has(entry.id) &&
                entry.name.toLowerCase().includes(needle),
            )
            .slice(0, maxResults)
        : [],
    // `taken` is rebuilt every render from `build`
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, needle, build],
  );

  function finish(result: TeamResult, label: string) {
    if (result.status !== "saved" && "message" in result && result.message) {
      setMessage(result.message);
      return;
    }
    setText("");
    setMessage(null);
    if (group.single) onClose();
    else {
      setAdded(label);
      input.current?.focus();
    }
  }

  async function pick(entry: Entry) {
    if (!domain || !data) return;
    finish(
      await onBuildCatalog(
        group.field,
        { add: { domain, id: entry.id }, catalogVersion: data.version },
        begin(),
      ),
      entry.name,
    );
  }

  async function typed(event?: FormEvent) {
    event?.preventDefault();
    const name = text.trim();
    if (!name) return;
    const lines = typedLines(build, group.field);
    finish(
      await onBuild(
        group.field,
        group.single ? name : lines ? `${lines}\n${name}` : name,
        begin(),
      ),
      name,
    );
  }

  return (
    <Dialog
      title={group.single ? `Choose a ${group.noun}` : `Add ${group.noun}`}
      serif={false}
      onClose={onClose}
    >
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
            name and press Add.
          </p>
        )}
        {added && (
          <p role="status" className="m-0 font-sans text-[13.5px] text-text-2">
            Added {added}. Search for another or close this window.
          </p>
        )}
        {message && (
          <p role="alert" className="m-0 font-sans text-[13.5px] text-text-2">
            {message}
          </p>
        )}
        {domain && data && !needle && (
          <p className="m-0 font-sans text-[13.5px] text-text-2">
            Type part of a name to search{" "}
            {entries.length.toLocaleString("en-US")} {group.label.toLowerCase()}
            .
          </p>
        )}
        {domain && data && needle && (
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
    </Dialog>
  );
}
