"use client";

import { useMemo } from "react";
import { PortraitArt } from "../../components/codex/portrait";
import { renditionSource } from "../catalog/portrait";
import type { Catalog } from "../catalog/schema";
import { SeatBuild } from "../team-builder/seat-build";
import { elementOf } from "../team-builder/present";
import type { PublicTeam } from "../team-sharing/projection";
import { buildTeamView, type SlotView } from "../team-sharing/view";
import type { RequestedCharacters } from "./schema";

/** What the requester accepts, said the same way on the request, in the builder and before publishing. */
export const charactersLine: Record<RequestedCharacters, string> = {
  owned: "They want a team made only with these characters.",
  any: "They also welcome characters that aren’t on this list.",
};

function Seat({ slot, catalog }: { slot: SlotView; catalog: Catalog }) {
  return (
    <li className="flex min-w-0 gap-2.5 rounded-lg border border-border bg-surface p-2">
      <span className="w-14 shrink-0">
        {slot.form ? (
          <PortraitArt
            name={slot.form.name}
            element={elementOf(slot.form)}
            src={renditionSource(slot.form, catalog, "thumbnail")}
            stage
            initialSize={22}
            glyphSize={0}
            frameOpacity={0}
            className="aspect-[4/5] rounded-md"
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid aspect-[4/5] place-items-center rounded-md border border-dashed border-border-control font-serif text-text-3"
          >
            ?
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col [overflow-wrap:anywhere]">
        <span className="font-sans text-[12px] font-medium leading-tight text-text-3">
          {slot.position < 4 ? "Front" : "Reserve"} {slot.numeral}
          {slot.intent && ` · ${slot.intent}`}
        </span>
        <b className="font-serif text-[15.5px] font-semibold leading-tight">
          {slot.name}
        </b>
        <span className="font-sans text-[12.5px] leading-tight text-text-3">
          {slot.form ? (slot.alias ?? slot.styleLabel) : slot.historicalLine}
        </span>
        <SeatBuild
          variant="public"
          plain
          build={slot.build}
          points={undefined}
          lightShadow={undefined}
          weaponType={slot.form?.weapon}
          armorType={slot.form?.armor}
        />
        {slot.note && (
          <span className="mt-1.5 text-[13.5px] leading-[1.45] text-text-2">
            {slot.note}
          </span>
        )}
      </span>
    </li>
  );
}

/** The team the requester uses now, with what each character carries. Plain text only, like a shared team. */
export function CurrentTeam({
  team,
  catalog,
}: {
  team: PublicTeam;
  catalog: Catalog;
}) {
  const view = useMemo(
    () =>
      buildTeamView(
        team,
        new Map(catalog.forms.map((form) => [form.id, form])),
      ),
    [team, catalog],
  );
  const seats = [...view.front, ...view.reserve].filter(
    (slot) => slot.form || slot.historical,
  );
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p className="font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
        {[view.name, view.purpose].filter(Boolean).join(" · ")}
      </p>
      {seats.length === 0 ? (
        <p className="font-sans text-[14px] text-text-2">
          This team has no characters yet.
        </p>
      ) : (
        <ul
          aria-label="Characters in the team"
          className="m-0 grid list-none gap-2 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr))]"
        >
          {seats.map((slot) => (
            <Seat key={slot.position} slot={slot} catalog={catalog} />
          ))}
        </ul>
      )}
      {view.sidekicks.length > 0 && (
        <p className="font-sans text-[13.5px] text-text-2 [overflow-wrap:anywhere]">
          Sidekicks:{" "}
          {view.sidekicks
            .map(
              (sidekick) =>
                `${sidekick.name} (${sidekick.position === "main" ? "Main" : "Sub"})`,
            )
            .join(", ")}
        </p>
      )}
      {view.strategy.map((paragraph, index) => (
        <p
          key={index}
          className="max-w-[68ch] whitespace-pre-line font-sans text-[14.5px] leading-[1.55] text-text-2 [overflow-wrap:anywhere]"
        >
          {paragraph}
        </p>
      ))}
    </div>
  );
}
