"use client";

import {
  ChevronDown,
  Copy,
  FolderOpen,
  Library,
  Link2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/button";
import { FilterChip, SearchField } from "../../components/ui/fields";
import { Bone, LoadingRegion } from "../../components/ui/skeleton";
import { Divider, libraryCard, libraryGrid, partyLines } from "./party-lines";

const numerals = ["I", "II", "III", "IV"];
const nothing = () => {};

/** A frontline seat that is taken: the arch, the name and what the character carries. */
function Seat({ numeral }: { numeral: string }) {
  return (
    <li className="relative flex min-w-0 flex-col">
      <span className="ef-seat flex w-full min-w-0 flex-1 flex-col rounded-xl border">
        <span className="ef-arch relative block">
          <Bone kind="plate" className="aspect-[4/5] w-full" />
          <span className="ef-numeral ef-waiting absolute grid min-w-7 place-items-center rounded-md bg-raised px-1.5 py-1 font-serif text-[14px] leading-none md:min-w-9 md:text-[17px]">
            {numeral}
          </span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Bone
            kind="line"
            className="w-3/5 text-[15px] leading-[1.15] md:text-[19px]"
          />
          <Bone kind="line" className="w-2/3 text-[12.5px] leading-tight" />
          <Bone kind="line" className="w-1/2 text-[12.5px]" />
          {/* What it carries: names on a wide seat, counts on a phone. */}
          <span className="mt-2.5 hidden w-full flex-col gap-2 border-t border-border pt-2 md:flex">
            {[2, 4].map((slots) => (
              <span key={slots} className="flex flex-col items-center gap-1">
                <Bone kind="line" className="w-14 text-[10.5px]" />
                <span className="grid w-full grid-cols-2 gap-1">
                  {Array.from({ length: slots }, (_, i) => (
                    <span
                      key={i}
                      className="h-7 rounded-lg border border-dashed border-text/10"
                    />
                  ))}
                </span>
              </span>
            ))}
          </span>
          <span className="mt-2.5 flex w-full flex-col items-center gap-1 md:hidden">
            <span className="flex gap-1">
              <span className="h-6 w-7 rounded-md border border-dashed border-border" />
              <span className="h-6 w-7 rounded-md border border-dashed border-border" />
            </span>
            <Bone kind="line" className="w-12 text-[11px] leading-[1.2]" />
            <Bone kind="line" className="w-14 text-[11px] leading-[1.2]" />
            <Bone kind="line" className="w-14 text-[11px] leading-[1.2]" />
          </span>
        </span>
      </span>
    </li>
  );
}

function BenchHeading({ children }: { children: string }) {
  return (
    <h3 className="mb-2.5 flex items-center gap-3 font-serif text-[19px] text-gold-ink after:h-px after:flex-1 after:bg-linear-to-r after:from-border-deco after:to-transparent after:opacity-60 after:content-['']">
      {children}
      <span className="-ml-1 font-sans text-[13px] text-text-2">optional</span>
    </h3>
  );
}

function BenchSeat({ round = false }: { round?: boolean }) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center border bg-surface",
        round
          ? "min-h-[75px] gap-2 rounded-[34px] border-transparent py-1 pl-1 pr-2"
          : "min-h-[72px] gap-2.5 rounded-md border-dashed border-border-control/70 p-2 max-lg:min-h-[83px]",
      )}
    >
      <Bone
        kind="plate"
        className={cn(
          "size-11 shrink-0 rounded-full",
          round ? "min-[90rem]:size-[60px]" : "md:size-[52px]",
        )}
      />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <Bone kind="line" className="w-14 text-[13px]" />
        <Bone
          kind="line"
          className="w-[min(130px,90%)] text-[19px] leading-[1.15]"
        />
      </span>
    </span>
  );
}

/** The team that was open: its title, the formation, the bench and the panel beside them on a wide screen. */
function OpenTeam() {
  return (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,440px)]">
      <div className="flex min-w-0 flex-col gap-4">
        {/* A phone keeps the team's own actions behind "My teams". */}
        <div className="flex items-center justify-between gap-3 md:hidden">
          <div className="min-w-0 flex-1">
            <Bone
              kind="line"
              className="w-[min(150px,80%)] text-[clamp(30px,3vw,46px)] leading-[1.1]"
            />
            <Bone kind="line" className="mt-1 w-36 text-[13px]" />
          </div>
          <Button className="ef-waiting shrink-0 px-3">
            My teams
            <ChevronDown size={16} />
          </Button>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3 max-md:hidden">
          <div className="min-w-0">
            <Bone kind="line" className="w-14 text-[13px]" />
            <Bone
              kind="line"
              className="w-[180px] text-[clamp(30px,3vw,46px)] leading-[1.1]"
            />
          </div>
          <div className="ef-waiting flex flex-wrap gap-2">
            <Button icon={<Pencil size={16} />}>Rename</Button>
            <Button icon={<Copy size={16} />}>Duplicate</Button>
            <span className="mx-1 w-px self-stretch bg-border" />
            <Button variant="tertiary" icon={<Trash2 size={16} />}>
              Delete
            </Button>
          </div>
        </div>
        <div className="ef-formation relative">
          <div className="relative mb-2.5 flex items-center gap-3">
            <h3 className="font-serif text-[13px] font-medium text-text-2">
              Frontline · order of action
            </h3>
            <span className="h-px flex-1 bg-linear-to-r from-border-deco to-transparent opacity-60" />
            <span className="hidden font-sans text-[12px] text-text-3 md:inline">
              Keys 1–6 choose a position
            </span>
          </div>
          <ol className="m-0 grid list-none grid-cols-4 gap-1 p-0 md:gap-3">
            {numerals.map((numeral) => (
              <Seat key={numeral} numeral={numeral} />
            ))}
          </ol>
          <div className="mt-3 flex flex-col gap-1.5">
            <Bone className="h-1.5 rounded-full" />
            <Bone kind="line" className="w-24 text-[12px]" />
          </div>
        </div>
        <div className="ef-bench grid gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div>
            <BenchHeading>Reserve</BenchHeading>
            <div className="grid grid-cols-2 gap-2">
              <BenchSeat />
              <BenchSeat />
            </div>
          </div>
          <div>
            <BenchHeading>Sidekicks</BenchHeading>
            <div className="grid grid-cols-2 gap-2">
              <BenchSeat round />
              <BenchSeat round />
            </div>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 flex-col rounded-lg border border-t-2 border-border border-t-border-deco bg-surface p-5 max-xl:hidden">
        <h3 className="font-serif text-[20px]">Composition</h3>
        <Bone kind="line" className="mb-3 mt-1 w-4/5 text-[14px]" />
        {[
          ["Positions", 58],
          ["Ownership", 72],
          ["Elements", 46, "chips"],
          ["Weapons", 84, "chips"],
          ["Light points", 24, 88],
          ["Shadow points", 24, 88],
          ["Stellar Awakening", 78, 40],
        ].map(([label, width, more]) => (
          <span
            key={label}
            className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 border-t border-border py-2 text-[14px]"
          >
            <span className="font-sans text-[13px] font-medium leading-[1.55] text-text-2">
              {label}
            </span>
            <span className="grid content-start">
              <Bone
                kind={more === "chips" ? "block" : "line"}
                className={more === "chips" ? "h-[30px]" : undefined}
                style={{ width: `${width}%` }}
              />
              {typeof more === "number" && (
                <Bone
                  kind="line"
                  className="text-[12.5px]"
                  style={{ width: `${more}%` }}
                />
              )}
            </span>
          </span>
        ))}
        <span className="grid border-t border-border pt-3 text-[13px]">
          <Bone kind="line" className="w-[88%]" />
          <Bone kind="line" className="w-[68%]" />
        </span>
        <h3 className="mt-5 font-serif text-[20px]">
          Purpose and strategy{" "}
          <span className="font-sans text-[13px] text-text-2">optional</span>
        </h3>
        <span className="mt-3 grid gap-1.5">
          <Bone kind="line" className="w-16 text-[13.5px]" />
          <Bone kind="outline" className="h-11" />
          <Bone kind="line" className="mt-2.5 w-28 text-[13.5px]" />
          <Bone kind="outline" className="h-24" />
        </span>
      </div>
    </div>
  );
}

/** No team yet: the empty table, with its places drawn and its words still to come. */
function EmptyTableSkeleton() {
  const place = (className: string, label: string) => (
    <span className="grid justify-items-center gap-1.5">
      <Bone kind="plate" className={cn("w-full", className)} />
      <Bone kind="line" className={cn("text-[15px]", label)} />
    </span>
  );
  const arch = "rounded-[50%_50%_4px_4px/36%_36%_4px_4px]";
  return (
    <div className="grid gap-8 rounded-xl border border-border bg-surface p-6 shadow-ef-1 md:p-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-12">
      <div className="flex flex-col items-start gap-4">
        <Bone
          kind="line"
          className="w-[min(370px,85%)] text-[clamp(28px,3.2vw,40px)] leading-[1.1]"
        />
        <span className="grid w-full max-w-[46ch] text-[16px] leading-relaxed">
          <Bone kind="line" className="w-full" />
          <Bone kind="line" className="w-[92%]" />
          <Bone kind="line" className="w-[60%] md:w-[18%]" />
        </span>
        <Button
          variant="primary"
          className="ef-waiting"
          icon={<Plus size={16} />}
        >
          Create a team
        </Button>
        <span className="grid w-full text-[14px]">
          <Bone kind="line" className="w-[min(440px,90%)]" />
          <Bone kind="line" className="w-2/5 sm:hidden" />
        </span>
      </div>
      <div className="grid gap-5 rounded-lg border border-border bg-canvas p-4 md:p-6">
        <div className="grid grid-cols-4 gap-2 md:gap-4">
          {numerals.map((numeral) => (
            <span key={numeral}>{place(cn(arch, "aspect-[4/5]"), "w-5")}</span>
          ))}
        </div>
        <div className="grid gap-5 border-t border-border pt-4 sm:grid-cols-2">
          <div className="grid grid-cols-2 gap-3">
            {place(cn(arch, "aspect-[5/2]"), "w-14")}
            {place(cn(arch, "aspect-[5/2]"), "w-14")}
          </div>
          <div className="grid grid-cols-2 content-center gap-3">
            {place("size-14! rounded-full", "w-20 text-[13px]")}
            {place("size-14! rounded-full", "w-20 text-[13px]")}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The first two teams' tabs, or the only one. */
function TeamTabs() {
  return (
    <div className="mb-4 flex gap-2 pb-1 max-sm:mb-[5px]">
      {["w-10", "w-14"].map((name) => (
        <span
          key={name}
          data-when={name === "w-14" ? "teams-many" : undefined}
          className="grid place-items-center"
        >
          <Bone kind="outline" className="col-start-1 row-start-1 h-11 w-22" />
          <Bone
            kind="line"
            className={cn("col-start-1 row-start-1 text-[14px]", name)}
          />
        </span>
      ))}
    </div>
  );
}

/** What an account has above its teams: where they are kept, its actions and the notice about Cloud ownership. */
function CloudControls() {
  return (
    <div
      data-when="teams-cloud"
      className="mb-4 flex flex-col gap-3 max-sm:mb-[5px]"
    >
      <div className="ef-waiting flex flex-wrap items-center gap-2">
        <FilterChip pressed onClick={nothing}>
          Cloud teams
        </FilterChip>
        <FilterChip pressed={false} onClick={nothing}>
          Teams on this device
        </FilterChip>
        <Button variant="tertiary">Copy device teams to Cloud</Button>
      </div>
      <div className="ef-waiting min-h-[51px]">
        <Button variant="tertiary">Refresh Cloud teams</Button>
      </div>
      <div className="flex flex-wrap items-start gap-3 rounded-md border border-border bg-surface px-4 py-3.5">
        <Bone className="mt-px size-5 shrink-0 rounded-full" />
        <div className="flex min-w-[min(100%,15rem)] flex-1 flex-col gap-[3px]">
          <Bone kind="line" className="w-[min(235px,90%)] text-[15px]" />
          <div className="text-[14px]">
            <Bone kind="line" className="w-[min(450px,100%)]" />
            <Bone kind="line" className="w-1/2 sm:hidden" />
          </div>
        </div>
        <Button className="ef-waiting">Load ownership</Button>
      </div>
    </div>
  );
}

/** A line of a team in the library: a crest where each portrait goes, over the bars of its name and points. */
function PartyLine({
  label,
  seats,
  columns,
  share,
}: {
  label: string;
  seats: number;
  columns: string;
  share: string;
}) {
  return (
    <div className={cn("min-w-0", share)}>
      <h4 className="mb-1 font-serif text-[13px] leading-none text-text-2">
        {label}
      </h4>
      <div className={cn("grid gap-1", columns)}>
        {Array.from({ length: seats }, (_, i) => (
          <span
            key={i}
            className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border"
          >
            <Bone kind="plate" className="aspect-[1/2] rounded-none" />
            <span className="grid h-[51px] place-items-center border-t border-border-deco/50 bg-secondary">
              <Bone kind="line" className="w-3/5 text-[13px]" />
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

function LibraryTeam({ second = false }: { second?: boolean }) {
  return (
    <div
      data-when={second ? "teams-many" : undefined}
      data-far={second ? 1 : undefined}
      className={cn(libraryCard, "border-border")}
    >
      <Bone kind="line" className="w-28 text-[20px] leading-[1.15]" />
      <div className="@container">
        <div className={partyLines.lines}>
          <PartyLine label="Front line" seats={4} {...partyLines.front} />
          <Divider className="ef-waiting" />
          <PartyLine label="Reserves" seats={2} {...partyLines.reserves} />
        </div>
      </div>
      <Bone kind="line" className="w-44 text-[13px]" />
      <div className="ef-waiting flex flex-wrap gap-2">
        <Button variant="primary" icon={<FolderOpen size={16} />}>
          Open
        </Button>
        <Button icon={<Copy size={16} />}>Duplicate</Button>
        <Button variant="tertiary" icon={<Trash2 size={16} />}>
          Delete
        </Button>
      </div>
    </div>
  );
}

/** The library: its heading, its search and the teams there are for sure: one, or two when there were several. */
function LibrarySkeleton() {
  return (
    <div className="flex flex-col gap-4 border-t-2 border-border-deco bg-surface p-[clamp(16px,2vw,32px)]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Bone kind="line" className="w-20 text-[13px]" />
          <Bone kind="line" className="w-40 text-h1" />
        </div>
        <Button
          variant="primary"
          className="ef-waiting"
          icon={<Plus size={16} />}
        >
          New team
        </Button>
      </div>
      <div className="flex flex-col gap-2.5">
        <SearchField
          label="Search teams"
          placeholder="Search teams, purposes and notes"
          value=""
          onChange={nothing}
          className="ef-waiting"
        />
        {/* Only teams with different purposes can be filtered by them. */}
        <div
          data-when="teams-purposes"
          className="ef-waiting flex flex-wrap gap-1.5"
        >
          {["w-20", "w-16"].map((name) => (
            <FilterChip key={name} check pressed={false} onClick={nothing}>
              <Bone kind="line" className={name} />
            </FilterChip>
          ))}
        </div>
      </div>
      <Bone kind="line" className="w-20 text-[13px]" />
      <div className={libraryGrid}>
        <LibraryTeam />
        <LibraryTeam second />
      </div>
    </div>
  );
}

/**
 * The teams themselves before they have been read, in the shape this device last showed: the empty table, an open team
 * (with a strip of tabs when there were several) or the library. Seats here are plates with the crest and the passing
 * light; a real empty seat is a dashed arch with a +, so the two are never confused. No name, count or ownership.
 */
export function TeamsSkeleton() {
  return (
    <>
      <div data-when="teams-none">
        <EmptyTableSkeleton />
      </div>
      <div data-when="teams-library">
        <TeamTabs />
        <LibrarySkeleton />
      </div>
      <div data-when="teams-open">
        <div data-when="teams-many" className="max-md:hidden">
          <TeamTabs />
        </div>
        <OpenTeam />
      </div>
    </>
  );
}

/** Team Builder before the route, catalog or account is ready: the page head, then the teams. */
export function TeamsLoading({ message }: { message: string }) {
  const head = (teams: boolean) => (
    <div className="ef-team-head mb-4 flex flex-wrap items-end justify-between gap-3 max-sm:mb-[5px]">
      <div className="min-w-0">
        <Bone kind="line" className="w-48 text-[14px]" />
        <Bone kind="line" className="w-[min(420px,90%)] text-[14px]" />
        {/* On this device the page also says whose ownership it uses, on a line of its own on a phone. */}
        <div data-when="teams-device" className="md:hidden">
          <Bone kind="line" className="w-[72%] text-[13px]" />
        </div>
      </div>
      <div
        data-when={teams ? undefined : "teams-sharing"}
        className="ef-waiting flex flex-wrap gap-2"
      >
        {teams && <Button icon={<Library size={16} />}>Library</Button>}
        <div data-when="teams-sharing">
          <Button variant="tertiary" icon={<Link2 size={16} />}>
            Published links
          </Button>
        </div>
        {teams && (
          <Button variant="primary" icon={<Plus size={16} />}>
            New team
          </Button>
        )}
      </div>
    </div>
  );
  return (
    <LoadingRegion
      message={message}
      className="ef-volume ef-teams min-h-dvh pb-16 pt-5"
    >
      {/* A phone with a team open has no page head: the team comes first. */}
      <div data-when="teams-open" className="max-md:hidden">
        {head(true)}
      </div>
      <div data-when="teams-none">{head(false)}</div>
      <div data-when="teams-library">{head(true)}</div>
      <CloudControls />
      <TeamsSkeleton />
    </LoadingRegion>
  );
}
