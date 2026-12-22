"use client";

import { useState, type ReactNode } from "react";

/** Icons that failed once stay on the drawn fallback for the rest of the session. */
const failed = new Set<string>();

/**
 * In-game icon (element, weapon, accessory) from the public artwork store, with the drawn glyph as fallback.
 * Off unless NEXT_PUBLIC_GAME_ICONS is "true", so no request goes out before the files are published.
 */
export function gameIconSource(name: string): string | null {
  if (process.env.NEXT_PUBLIC_GAME_ICONS !== "true") return null;
  try {
    const base = new URL(process.env.NEXT_PUBLIC_ARTWORK_BASE_URL ?? "");
    if (base.protocol !== "https:" && base.hostname !== "localhost")
      return null;
    if (!base.pathname.endsWith("/")) base.pathname += "/";
    return new URL("icons/" + name + ".png?v=1", base).href;
  } catch {
    return null;
  }
}

export function GameIcon({
  name,
  size,
  className,
  fallback,
}: {
  name: string;
  size: number;
  className?: string;
  fallback: ReactNode;
}) {
  const [, rerender] = useState(0);
  const src = gameIconSource(name);
  if (!src || failed.has(name)) return <>{fallback}</>;
  // The game art carries its own disc and margin, so it needs more room than a drawn glyph to stay legible.
  const box = Math.round(size * 1.45);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={box}
      height={box}
      decoding="async"
      className={className ? className + " shrink-0" : "shrink-0"}
      style={{ width: box, height: box, objectFit: "contain" }}
      onError={() => {
        failed.add(name);
        rerender((n) => n + 1);
      }}
    />
  );
}
