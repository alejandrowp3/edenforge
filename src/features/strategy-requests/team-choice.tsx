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
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { ChoiceGroup } from "./inputs";
import type { RequestedCharacters } from "./schema";
import { hasInvalidText } from "./text";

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
  // Read while rendering: the query re-renders this hook only for what it saw used, and `problem` runs on a click.
  const { isFetching } = cloud;
  // Also after a refresh that failed: the teams still listed may be older than the ones saved.
  const failed = cloudTeams && cloud.isError;
  /** A Cloud team was picked and the list that holds it is not here, so it can be neither shown nor dropped. */
  const unresolved = (pick: TeamPick) =>
    cloudTeams && !cloud.data && pick.startsWith("cloud:");
  const find = (pick: TeamPick) =>
    groups
      .flatMap((group) => group.options)
      .find((option) => option.value === pick)?.team;
  return {
    groups: groups.filter((group) => group.options.length > 0),
    loading: cloudTeams && cloud.isPending,
    failed,
    retry: () => void cloud.refetch(),
    unresolved,
    /** The pick as it can be shown: a team deleted since it was picked is no pick at all. */
    current: (pick: TeamPick) =>
      pick === "keep" || unresolved(pick) || find(pick) ? pick : "",
    /** Why this pick cannot be reviewed yet, said to the owner. A preview must never drop or date a team in silence. */
    problem(pick: TeamPick): string | undefined {
      if (pick.startsWith("cloud:") && cloudTeams) {
        // An edit made a moment ago is still on its way while the list refreshes.
        if (isFetching)
          return "Your teams are still loading. Try again in a moment.";
        if (failed || unresolved(pick))
          return "Your Cloud teams couldn’t be loaded. Try again, or choose another team.";
      }
      const team = find(pick);
      return team && hasInvalidText(team)
        ? `“${team.name}” has a character in its names or notes that can’t be published. Type that text again in the Team Builder, or choose another team.`
        : undefined;
    },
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
  const unresolved = teams.unresolved(value);
  const none =
    teams.groups.length === 0 && published === undefined && !unresolved;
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
        {unresolved && <option value={value}>The Cloud team you chose</option>}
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
        {none && !teams.loading && !teams.failed ? (
          <>
            No saved teams with characters yet. You can{" "}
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
      {teams.failed && (
        <InlineNotice
          tone="warning"
          actions={<Button onClick={teams.retry}>Try again</Button>}
        >
          Your Cloud teams couldn’t be loaded, so this list may be missing some
          or show older versions.
        </InlineNotice>
      )}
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
