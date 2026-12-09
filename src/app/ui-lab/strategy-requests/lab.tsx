"use client";

import { useState } from "react";
import { ThemeToggleForLab } from "./theme";
import {
  PhaseEditor,
  PhaseList,
} from "../../../features/strategy-requests/guidance";
import type { Phase } from "../../../features/strategy-requests/guidance";
import { Button } from "../../../components/ui/button";
import { VideoCard } from "../../../features/strategy-requests/video-card";
import {
  detailedStrategy,
  emptyOptionals,
  longContent,
  maximumStrategy,
  shortRecommendation,
  slots,
} from "../../../../tests/fixtures/strategy-guidance";

const scenarios: Record<string, Phase[]> = {
  short: shortRecommendation,
  detailed: detailedStrategy,
  long: longContent,
  maximum: maximumStrategy,
  empty: emptyOptionals,
  none: [],
};
const videos = [
  {
    id: "dQw4w9WgXcQ",
    start: 75,
    note: "Opening rotation, synthetic reference.",
  },
  {
    id: "aqz-KE-bpKQ",
    start: 3725,
    note: (
      "非常に長い説明: ".repeat(12) + "https://example.invalid/".repeat(6)
    ).slice(0, 200),
  },
  { id: "jNQXAC9IVRw" },
  { id: "not-valid" },
];

export function StrategyRequestsLab({
  scenario,
  mode,
}: {
  scenario: string;
  mode: "edit" | "read";
}) {
  const [showVideos, setShowVideos] = useState(true);
  const [phases, setPhases] = useState<Phase[]>(scenarios[scenario] ?? []);
  return (
    <div
      data-lab-ready
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 bg-canvas p-4 text-text"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-serif text-h2">
          Strategy UI lab · {scenario} · {mode}
        </h1>
        <ThemeToggleForLab />
      </header>
      {scenario === "video" ? (
        <>
          <Button onClick={() => setShowVideos((v) => !v)}>
            {showVideos ? "Unmount video cards" : "Mount video cards"}
          </Button>
          {showVideos && (
            <ul className="flex flex-col gap-4">
              {videos.map((video, i) => (
                <li key={i}>
                  <VideoCard video={video} label={`Video ${i + 1}`} />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : mode === "edit" ? (
        <>
          <PhaseEditor phases={phases} onChange={setPhases} actors={slots} />
          <output data-lab-json className="sr-only">
            {JSON.stringify(phases)}
          </output>
        </>
      ) : (
        <PhaseList phases={phases} actors={slots} />
      )}
    </div>
  );
}
