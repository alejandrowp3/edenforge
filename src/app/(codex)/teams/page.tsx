import type { Metadata } from "next";

import { TeamRoute } from "../../../features/preview/team-route";

export const metadata: Metadata = { title: "Team Builder · EdenForge" };

export default function TeamsPage() {
  return (
    <TeamRoute
      cloudTeams={process.env.EDENFORGE_CLOUD_TEAMS_DEVELOPMENT === "1"}
      sharing={process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT === "1"}
    />
  );
}
