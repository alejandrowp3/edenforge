"use client";

import { useMemo } from "react";
import { SealedRegion } from "../../../components/ui/skeleton";
import type { Form } from "../../catalog/schema";
import { positions } from "../../team-builder/model";
import { PartyBoard } from "../../team-builder/party-strip";
import { positionLabels } from "../../team-builder/picks";
import { sidekickName } from "../../team-builder/sidekicks";
import { ProposedGear } from "../current-team";
import { PhaseList } from "../guidance";
import { readProposalEnvelope, type ProposalEnvelope } from "../schema";
import { useRequestsCatalog } from "../snapshot-view";
import { VideoCard } from "../video-card";
import { actorOptions, formView } from "./present";
import type { SnapshotIndex } from "./snapshot-index";

// The proposal reader shared by its author (My contributions) and its
// requester (request review). Both read the same envelope the same way:
// formation, sidekicks, explanation, combat guidance and videos that load
// nothing from YouTube until their own Play.

/** A withdrawn tombstone or a newer envelope is never interpreted as a team. */
export function envelopeOf(content: unknown): ProposalEnvelope | null {
  const read = readProposalEnvelope(content);
  return read.status === "supported" ? read.value : null;
}

export function ProposalTeam({
  envelope,
  named = true,
  shared,
  unlisted,
}: {
  envelope: ProposalEnvelope;
  /** False where the screen's own heading already names the team. */
  named?: boolean;
  /** The characters of the request, when it can be read: their stars and points go on the cards. */
  shared?: SnapshotIndex;
  /** What to call characters that are not among them. Without it the team says nothing about that. */
  unlisted?: string;
}) {
  const { data: catalog, failed } = useRequestsCatalog();
  const forms = useMemo(
    () => new Map<string, Form>(catalog?.forms.map((f) => [f.id, f]) ?? []),
    [catalog],
  );
  const phases = envelope.guidance?.phases ?? [];
  const videos = envelope.videos ?? [];
  const formIds = positions.map(
    (position) => envelope.team.slots[position].assignment?.formId ?? null,
  );
  const actors = actorOptions(formIds, forms, catalog ?? undefined);
  const fullName = (formId: string) =>
    formView(formId, forms, catalog ?? undefined).full;
  const outside =
    // With nobody shared the whole game was on offer, so nobody is out of place.
    shared && shared.ids.length > 0 && unlisted && catalog
      ? formIds.filter(
          (formId): formId is string =>
            formId !== null &&
            forms.has(formId) &&
            !shared.forms.has(formId) &&
            !shared.teamOnly.includes(formId),
        )
      : [];
  const unknown = catalog
    ? formIds.filter((formId) => formId !== null && !forms.has(formId))
    : [];
  const sidekicks = (["main", "sub"] as const).flatMap((position) => {
    const name = sidekickName(envelope.team.sidekicks[position]);
    return name ? [`${name} (${position === "main" ? "Main" : "Sub"})`] : [];
  });
  return (
    <section
      aria-labelledby="contribution-team"
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-3 sm:p-4"
    >
      <h2
        id="contribution-team"
        className={
          named
            ? "font-serif text-[21px] leading-tight [overflow-wrap:anywhere]"
            : "sr-only"
        }
      >
        {named ? envelope.team.name : "Team"}
      </h2>
      {catalog ? (
        <PartyBoard
          formIds={formIds}
          catalog={catalog}
          facts={({ id }) => {
            const entry = shared?.forms.get(id);
            return {
              points: entry?.points ?? undefined,
              awakened: entry?.awakened === true,
            };
          }}
        />
      ) : failed ? (
        // Without the catalog there are no names or portraits: the identifiers are all there is to read.
        <ol className="grid gap-1.5 font-sans text-[14px] min-[480px]:grid-cols-2">
          {positions.map((position) => (
            <li key={position} className="flex min-w-0 gap-2">
              <span className="w-[5.5rem] shrink-0 text-text-3">
                {positionLabels[position]}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {formIds[position] ?? "Empty"}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <SealedRegion message="Loading the team…" className="min-h-[260px]" />
      )}
      {unknown.length > 0 && (
        <p className="font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
          Not in this version of EdenForge: {unknown.join(", ")}
        </p>
      )}
      {outside.length > 0 && (
        <p className="font-sans text-[14px] text-text [overflow-wrap:anywhere]">
          {unlisted}: {outside.map(fullName).join("; ")}
        </p>
      )}
      {sidekicks.length > 0 && (
        <p className="font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
          Sidekicks: {sidekicks.join(", ")}
        </p>
      )}
      {envelope.team.strategyNotes && (
        <div className="flex max-w-[68ch] flex-col gap-1">
          <h3 className="font-serif text-[17px] font-semibold text-text">
            Why this team
          </h3>
          <p className="whitespace-pre-line font-sans text-[16px] leading-[1.6] text-text [overflow-wrap:anywhere]">
            {envelope.team.strategyNotes}
          </p>
        </div>
      )}
      {(catalog || failed) && (
        <ProposedGear team={envelope.team} catalog={catalog ?? null} />
      )}
      {phases.length > 0 && (
        <section
          aria-labelledby="contribution-guidance"
          className="flex min-w-0 flex-col gap-2 border-t border-border pt-3"
          data-contribution-guidance
        >
          <h3
            id="contribution-guidance"
            className="font-serif text-[15px] font-semibold text-text"
          >
            Combat guidance
          </h3>
          <PhaseList phases={phases} actors={actors} />
        </section>
      )}
      {videos.length > 0 && (
        <section
          aria-labelledby="contribution-videos"
          className="flex min-w-0 flex-col gap-2 border-t border-border pt-3"
          data-contribution-videos
        >
          <h3
            id="contribution-videos"
            className="font-serif text-[15px] font-semibold text-text"
          >
            Videos
          </h3>
          <ul className="flex min-w-0 flex-col gap-3">
            {videos.map((video, i) => (
              <li key={video.id} className="min-w-0">
                <VideoCard video={video} label={`Video ${i + 1}`} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
