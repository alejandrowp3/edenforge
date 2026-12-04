"use client";

import { useState, type CSSProperties } from "react";
import Image from "next/image";
import { cn } from "../../lib/cn";
import { elementKey, PathIcon } from "../icons";
import { elementPaths } from "../icon-paths";

/** Element-tinted field with a faint gold ring behind the initial. The approved symbolic crest. */
export function crestBackground(element?: string) {
  const e = elementKey(element);
  return `radial-gradient(circle at 50% 42%, transparent 0 31%, color-mix(in oklab, var(--ef-border-deco) 34%, transparent) 31.6% 32.6%, transparent 33.2%), linear-gradient(165deg, color-mix(in oklab, var(--ef-el-${e}-fill) 30%, var(--ef-surface)), color-mix(in oklab, var(--ef-el-${e}-fill) 12%, var(--ef-sunken)))`;
}

const inkClass: Record<string, string> = {
  fire: "text-el-fire",
  water: "text-el-water",
  earth: "text-el-earth",
  wind: "text-el-wind",
  thunder: "text-el-thunder",
  shade: "text-el-shade",
  crystal: "text-el-crystal",
  none: "text-el-none",
  unknown: "text-el-unknown",
};

/**
 * Crest plus an optional authorized portrait, inside the gold frame hairline.
 * The image never blocks render and falls back to the crest if it fails.
 */
export function PortraitArt({
  name,
  element,
  src,
  initialSize,
  glyphSize,
  glyphPosition = "bottom",
  dim = false,
  frameOpacity = 0.9,
  objectY = 18,
  className,
  style,
}: {
  name: string;
  element?: string;
  src?: string | null;
  initialSize: number;
  glyphSize: number;
  glyphPosition?: "bottom" | "middle";
  /** Grayscale and fade for nothing-owned records and not-owned tiles. */
  dim?: boolean;
  frameOpacity?: number;
  objectY?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const key = elementKey(element);
  const showImage = Boolean(src) && src !== failed;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block aspect-[4/5] w-full overflow-hidden rounded-md transition-[filter] duration-base ease-standard",
        className,
      )}
      style={{
        background: crestBackground(element),
        filter: dim ? "grayscale(.7) opacity(.62)" : undefined,
        ...style,
      }}
    >
      <span
        className={cn(
          "absolute inset-0 grid place-items-center font-serif font-semibold opacity-[.62]",
          inkClass[key],
        )}
        style={{
          fontSize: initialSize,
          paddingBottom: glyphPosition === "bottom" ? "14%" : "22%",
        }}
      >
        {name.charAt(0).toLocaleUpperCase("en")}
      </span>
      <PathIcon
        d={elementPaths[key][1]}
        size={glyphSize}
        className={cn(
          "absolute left-1/2 -translate-x-1/2 opacity-80",
          glyphPosition === "bottom" ? "bottom-[11%]" : "top-[52%]",
          inkClass[key],
        )}
      />
      {showImage && (
        <Image
          src={src!}
          unoptimized
          width={160}
          height={160}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src!)}
          className="absolute inset-0 size-full object-cover"
          style={{ objectPosition: `50% ${objectY}%` }}
        />
      )}
      <span
        className="absolute inset-[3px] rounded-sm border border-border-deco"
        style={{ opacity: frameOpacity }}
      />
    </span>
  );
}
