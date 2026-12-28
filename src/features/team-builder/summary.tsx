"use client";

import {
  ElementIcon,
  WeaponIcon,
  elementLabels,
  weaponName,
} from "../../components/icons";
import { cn } from "../../lib/cn";
import { noun } from "../../lib/plural";
import type { Catalog } from "../catalog/schema";
import { summarizeTeam, type CollectionAvailability } from "./composition";
import type { Team } from "./model";
import { ownershipText } from "./present";

type Summary = ReturnType<typeof summarizeTeam>;

const chip =
  "inline-flex items-center gap-1.5 rounded-sm border border-border bg-surface px-2 py-1 font-sans text-[13px] text-text";

function Stat({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 border-t border-border py-2">
      <dt className="font-sans text-[13px] font-medium leading-[1.55] text-text-2">
        {label}
      </dt>
      <dd className="m-0 font-sans text-[14px] text-text [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  );
}

function alignment(
  label: string,
  value: Summary["points"]["light"],
  missing: number,
  known: boolean,
  loading: boolean,
) {
  if (loading)
    return (
      <>
        Loading…
        <span className="block font-sans text-[12.5px]">&nbsp;</span>
      </>
    );
  if (value.knownIdentities === 0) {
    return (
      <>
        Unknown
        <span className="block font-sans text-[12.5px] text-text-2">
          {known
            ? `No recorded ${label} points for these characters`
            : "The collection is not available"}
        </span>
      </>
    );
  }
  return (
    <>
      <span className="font-numeric">{value.subtotal}</span>
      <span className="block font-sans text-[12.5px] text-text-2">
        Known subtotal from {value.knownIdentities}{" "}
        {noun(value.knownIdentities, "character")}
        {missing > 0 ? `; ${missing} without a recorded value` : ""}
      </span>
    </>
  );
}

/** Every figure is derived from the stored team, the catalog and the recorded collection. Unknown is never shown as 0. */
export function TeamSummary({
  team,
  catalog,
  source,
}: {
  team: Team;
  catalog: Catalog;
  source: CollectionAvailability;
}) {
  const forms = new Map(catalog.forms.map((form) => [form.id, form]));
  const summary = summarizeTeam(team, forms, source);
  const loading = source.status === "unavailable" && source.loading === true;
  const counts = {
    owned: 0,
    unowned: 0,
    "not-recorded": 0,
    unknown: 0,
    loading: 0,
  };
  for (const { ownership } of summary.assignments) counts[ownership]++;
  const filled = summary.assignments.length;
  const eligible = summary.assignments.filter(
    (a) => a.stellarEligible === true,
  ).length;
  const recorded = summary.assignments.filter(
    (a) => a.stellarRecorded === true,
  ).length;
  const elementEntries = Object.entries(summary.elements);
  const weaponEntries = Object.entries(summary.weapons);

  return (
    <section aria-labelledby="summary-title" className="flex flex-col gap-3">
      <h3 id="summary-title" className="font-serif text-[20px]">
        Composition
      </h3>
      <p className="-mt-2 font-sans text-[14px] text-text-2">
        Choose anyone to change their style, role or equipment.
      </p>
      <dl className="m-0 border-b border-border">
        <Stat label="Positions">
          {summary.filledFrontline} of 4 frontline · {summary.filledReserves} of
          2 reserve
        </Stat>
        <Stat label="Ownership">
          {loading ? (
            ownershipText.loading.short
          ) : source.status === "unavailable" ? (
            <>
              {ownershipText.unknown.label}. The collection is not available on
              this screen.
            </>
          ) : filled === 0 ? (
            "No characters yet"
          ) : (
            (["owned", "unowned", "not-recorded"] as const)
              .filter((key) => counts[key] > 0)
              .map(
                (key) =>
                  `${counts[key]} ${ownershipText[key].label.toLowerCase()}`,
              )
              .join(" · ")
          )}
        </Stat>
        <Stat label="Elements">
          {elementEntries.length === 0 ? (
            "None recorded"
          ) : (
            <span className="flex flex-wrap gap-1.5">
              {elementEntries.map(([element, count]) => (
                <span key={element} className={chip}>
                  <ElementIcon element={element} size={13} />
                  {elementLabels[element] ?? element} {count}
                </span>
              ))}
            </span>
          )}
          {summary.missingElementCount > 0 && (
            <span className="mt-1 block font-sans text-[12.5px] text-text-2">
              {summary.missingElementCount} without a recorded element
            </span>
          )}
        </Stat>
        <Stat label="Weapons">
          {weaponEntries.length === 0 ? (
            "None recorded"
          ) : (
            <span className="flex flex-wrap gap-1.5">
              {weaponEntries.map(([weapon, count]) => (
                <span key={weapon} className={chip}>
                  <WeaponIcon weapon={weapon} size={13} />
                  {weaponName(weapon)} {count}
                </span>
              ))}
            </span>
          )}
          {summary.missingWeaponCount > 0 && (
            <span className="mt-1 block font-sans text-[12.5px] text-text-2">
              {summary.missingWeaponCount} without a recorded weapon
            </span>
          )}
        </Stat>
        <Stat label="Light points">
          {alignment(
            "Light",
            summary.points.light,
            summary.missingProgressionCount,
            source.status === "available",
            loading,
          )}
        </Stat>
        <Stat label="Shadow points">
          {alignment(
            "Shadow",
            summary.points.shadow,
            summary.missingProgressionCount,
            source.status === "available",
            loading,
          )}
        </Stat>
        <Stat label="Stellar Awakening">
          {eligible} eligible in the catalog · {filled - eligible} not listed
          {source.status === "available"
            ? ` · ${recorded} recorded`
            : loading
              ? " · loading…"
              : ""}
        </Stat>
      </dl>
      <p className={cn("font-sans text-[12.5px] text-text-3")}>
        Figures use only what the catalog and your collection record. Planning a
        team never changes the collection.
      </p>
    </section>
  );
}
