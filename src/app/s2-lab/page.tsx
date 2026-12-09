import type { Metadata } from "next";
import { parseYouTubeReference } from "../../features/strategy-requests/video";
import { LabCard } from "./lab";

export const metadata: Metadata = { title: "S2 lab", robots: { index: false, follow: false }, referrer: "no-referrer" };
const inputs = [
  { url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", note: "Short clip" },
  { url: "https://youtu.be/aqz-KE-bpKQ", start: "1:30", note: "Long clip from 1:30" },
  { url: "https://www.youtube.com/watch?v=kJQP7kiw5Fk", note: "Embedding refused" },
];
export default async function S2Lab({ searchParams }: { searchParams: Promise<{ iref?: string; v?: string }> }) {
  const { iref, v } = await searchParams;
  const mode = iref === "none" || iref === "swoc" ? iref : "origin";
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: 16 }}>
      <h1>S2 lab (synthetic)</h1>
      <p id="synthetic">SYNTH-COLLECTION-MARKER-4f7a</p>
      <ul style={{ padding: 0 }}>
        {[...(v ? [{ url: `https://www.youtube.com/watch?v=${v}`, note: "Probe", start: undefined as string | undefined }] : []), ...inputs].map((i) => {
          const p = parseYouTubeReference(i.url, i.start ? { startOverride: i.start } : {});
          return p.ok ? <LabCard key={p.video.id + i.note} id={p.video.id} start={p.video.start} note={i.note} iref={mode} /> : null;
        })}
      </ul>
    </main>
  );
}
