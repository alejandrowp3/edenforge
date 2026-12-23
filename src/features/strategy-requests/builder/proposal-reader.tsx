"use client";

import { useMemo } from "react";
import type { Form } from "../../catalog/schema";
import { positions } from "../../team-builder/model";
import { positionLabels, sidekickLabels } from "../../team-builder/picks";
import { sidekickName } from "../../team-builder/sidekicks";
import { PhaseList } from "../guidance";
import { readProposalEnvelope, type ProposalEnvelope } from "../schema";
import { useRequestsCatalog } from "../snapshot-view";
import { VideoCard } from "../video-card";
import { actorOptions, formView } from "./present";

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
}: {
  envelope: ProposalEnvelope;
  /** False where the screen's own heading already names the team. */
  named?: boolean;
}) {
  const catalog = useRequestsCatalog().data;
  const forms = useMemo(
    () => new Map<string, Form>(catalog?.forms.map((f) => [f.id, f]) ?? []),
    [catalog],
  );
  const phases = envelope.guidance?.phases ?? [];
  const videos = envelope.videos ?? [];
  const actors = actorOptions(
    positions.map(
      (position) => envelope.team.slots[position].assignment?.formId ?? null,
    ),
    forms,
    catalog ?? undefined,
  );
  return (
    <section
      aria-labelledby="contribution-team"
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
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
      <ol className="grid gap-1.5 font-sans text-[14px] min-[480px]:grid-cols-2">
        {positions.map((position) => {
          const formId = envelope.team.slots[position].assignment?.formId;
          return (
            <li key={position} className="flex min-w-0 gap-2">
              <span className="w-[5.5rem] shrink-0 text-text-3">
                {positionLabels[position]}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {formId ? (
                  formView(formId, forms, catalog ?? undefined).full
                ) : (
                  <span className="text-text-3">Empty</span>
                )}
              </span>
            </li>
          );
        })}
        {(["main", "sub"] as const).map((position) => (
          <li key={position} className="flex min-w-0 gap-2">
            <span className="w-[5.5rem] shrink-0 text-text-3">
              {sidekickLabels[position].replace(" Sidekick", "")}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {sidekickName(envelope.team.sidekicks[position]) ?? (
                <span className="text-text-3">None</span>
              )}
            </span>
          </li>
        ))}
      </ol>
      {envelope.team.strategyNotes && (
        <p className="whitespace-pre-line font-sans text-[15px] leading-[1.6] text-text [overflow-wrap:anywhere]">
          {envelope.team.strategyNotes}
        </p>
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
