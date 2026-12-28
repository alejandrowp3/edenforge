"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { fetchCloudTeams } from "../team-builder/cloud-workspace";
import { cloudTeamsKey } from "../team-builder/cloud-key";
import {
  readGuestTeamLibrary,
  type GuestTeamEntry,
} from "../team-builder/library";
import { projectPublicTeam, type PublicTeam } from "../team-sharing/projection";
import { ChoiceGroup } from "./inputs";
import type { RequestedCharacters } from "./schema";

/** "" is no team, "keep" is the one already published, anything else is a saved team. */
export type TeamPick = string;

const hasCharacters = ({ team }: GuestTeamEntry) =>
  team.slots.some((slot) => slot.assignment);

/** The teams the owner can attach: their Cloud teams, and the ones kept in this browser. Empty teams are left out. */
export function useMyTeams(account: string, cloudTeams: boolean) {
  const cloud = useQuery({
    queryKey: [...cloudTeamsKey(account), "choice"],
    queryFn: ({ signal }) => fetchCloudTeams(account, signal),
    enabled: cloudTeams,
    retry: false,
    staleTime: 0,
  });
  const [device] = useState(() => {
    try {
      return readGuestTeamLibrary(window.localStorage)?.teams ?? [];
    } catch {
      return [];
    }
  });
  const groups = [
    { source: "cloud", label: "Cloud teams", teams: cloud.data?.teams ?? [] },
    { source: "device", label: "On this device", teams: device },
  ].map((group) => ({
    ...group,
    options: group.teams.filter(hasCharacters).map((entry) => ({
      value: `${group.source}:${entry.team.id}`,
      team: entry.team,
    })),
  }));
  const loading = cloudTeams && cloud.isPending;
  const find = (pick: TeamPick) =>
    groups
      .flatMap((group) => group.options)
      .find((option) => option.value === pick)?.team;
  return {
    groups: groups.filter((group) => group.options.length > 0),
    loading,
    failed: cloud.isError,
    /** The pick as it can be shown: a team deleted since it was picked is no pick at all. */
    current: (pick: TeamPick) =>
      pick === "keep" || loading || find(pick) ? pick : "",
    /** A Cloud team was picked and the list that holds it has not arrived. */
    waiting: (pick: TeamPick) => loading && pick.startsWith("cloud:"),
    /** What the server is asked to publish: undefined keeps the published team, null shares none. */
    read(pick: TeamPick): PublicTeam | null | undefined {
      if (pick === "keep") return undefined;
      const team = find(pick);
      return team ? projectPublicTeam(team) : null;
    },
  };
}

export function TeamChoice({
  teams,
  value,
  onChange,
  published,
}: {
  teams: ReturnType<typeof useMyTeams>;
  value: TeamPick;
  onChange: (next: TeamPick) => void;
  /** Name of the team this request already shows. */
  published?: string;
}) {
  const id = useId();
  const none = teams.groups.length === 0 && published === undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="font-serif text-[14px] font-semibold text-text"
      >
        The team you use now
        <span className="ml-1.5 font-normal text-text-3">(optional)</span>
      </label>
      <select
        id={id}
        value={value}
        disabled={none}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
      >
        <option value="">
          {teams.loading ? "Loading your teams…" : "Don’t share a team"}
        </option>
        {published !== undefined && (
          <option value="keep">Keep “{published}” as published</option>
        )}
        {teams.groups.map((group) => (
          <optgroup key={group.source} label={group.label}>
            {group.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.team.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <p id={`${id}-hint`} className="font-sans text-[13px] text-text-3">
        {none && !teams.loading ? (
          <>
            {teams.failed
              ? "Your Cloud teams couldn’t be loaded. Close this and try again, or "
              : "No saved teams with characters yet. You can "}
            <Link
              href="/teams"
              className="font-medium text-gold-ink underline underline-offset-2"
            >
              build one in the Team Builder
            </Link>
            .
          </>
        ) : (
          "Helpers see its characters, equipment and notes, and can start from it."
        )}
      </p>
    </div>
  );
}

export function CharactersChoice({
  value,
  onChange,
}: {
  value: RequestedCharacters | null;
  onChange: (next: RequestedCharacters) => void;
}) {
  return (
    <ChoiceGroup
      label="Characters helpers can use"
      stacked
      value={value}
      options={[
        { value: "owned", label: "Only mine", hint: "The ones I share" },
        { value: "any", label: "Any character", hint: "Even ones I don’t own" },
      ]}
      onChange={onChange}
    />
  );
}
