import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import tokens from "../../styles/edenforge.tokens.json";

export const shareCardSize = { width: 1200, height: 630 };

const dark = (name: keyof typeof tokens.color) =>
  (tokens.color[name] as { dark: string }).dark;

/**
 * The card a link to EdenForge shows in chat apps and social sites. Brand only: the lockup and two lines of text.
 * No game artwork, so nothing here depends on permission from the rights holders.
 */
export async function shareCard(title: string, line: string) {
  const lockup = await readFile(
    join(process.cwd(), "public", "brand", "lockup-on-dark.svg"),
  );
  const src = `data:image/svg+xml;base64,${lockup.toString("base64")}`;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: dark("canvas"),
      }}
    >
      <div
        style={{
          width: 1096,
          height: 526,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 44,
          border: `2px solid ${dark("border")}`,
          background: dark("surface"),
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} width={756} height={180} alt="" />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 14,
          }}
        >
          <div style={{ fontSize: 40, color: dark("text") }}>{title}</div>
          <div style={{ fontSize: 30, color: dark("text-2") }}>{line}</div>
        </div>
      </div>
    </div>,
    { ...shareCardSize },
  );
}
