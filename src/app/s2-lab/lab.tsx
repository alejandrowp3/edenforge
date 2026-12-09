"use client";
// S2 experiment only. Never merged. Click-to-load YouTube card with a configurable iframe referrerpolicy.
import { useState } from "react";

type Props = { id: string; start?: number; note: string; iref: "origin" | "none" | "swoc" };
const policy = { origin: "origin", swoc: "strict-origin-when-cross-origin", none: undefined } as const;

export function LabCard({ id, start, note, iref }: Props) {
  const [playing, setPlaying] = useState(false);
  const src = `https://www.youtube-nocookie.com/embed/${id}?${start ? `start=${start}&` : ""}rel=0`;
  const watch = `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ""}`;
  const btn = { minHeight: 44, minWidth: 44, padding: "0 16px", border: "1px solid var(--ef-border-control)", borderRadius: 8, background: "var(--ef-secondary)", color: "var(--ef-text)", display: "inline-flex", alignItems: "center" } as const;
  return (
    <li style={{ listStyle: "none", background: "var(--ef-surface)", border: "1px solid var(--ef-border)", borderRadius: 12, padding: 12, marginBottom: 16 }}>
      <div style={{ aspectRatio: "16/9", background: "var(--ef-sunken)", borderRadius: 8, overflow: "hidden", display: "grid", placeItems: "center" }}>
        {playing ? (
          <iframe title="YouTube video player" src={src} loading="lazy" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" allow="fullscreen" allowFullScreen referrerPolicy={policy[iref]} style={{ width: "100%", height: "100%", border: 0 }} />
        ) : (
          <span aria-hidden>Video</span>
        )}
      </div>
      <p>{note}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {playing ? (
          <button type="button" className="s2-play" style={btn} onClick={() => setPlaying(false)}>Close player</button>
        ) : (
          <button type="button" className="s2-play" style={btn} onClick={() => setPlaying(true)}>Play here</button>
        )}
        <a style={btn} href={watch} target="_blank" rel="noopener noreferrer">Open on YouTube</a>
      </div>
    </li>
  );
}
