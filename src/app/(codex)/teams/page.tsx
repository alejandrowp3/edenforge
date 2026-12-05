import type { Metadata } from "next";

import { TeamRoute } from "../../../features/preview/team-route";

export const metadata: Metadata = { title: "Team Builder Preview · EdenForge" };

export default function TeamsPage() {
  return <TeamRoute />;
}
