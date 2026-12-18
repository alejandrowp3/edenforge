"use client";

import { useState, type CSSProperties } from "react";
import Image from "next/image";
import { cn } from "../../lib/cn";
import { elementKey, PathIcon } from "../icons";
import { elementPaths } from "../icon-paths";

/** Element-tinted field with a faint gold ring behind the initial. The approved symbolic crest. */
export function crestBackground(element?: string, ring = true) {
  const e = elementKey(element);
  return `${ring ? "radial-gradient(circle at 50% 42%, transparent 0 31%, color-mix(in oklab, var(--ef-border-deco) 34%, transparent) 31.6% 32.6%, transparent 33.2%), " : ""}linear-gradient(165deg, color-mix(in oklab, var(--ef-el-${e}-fill) 30%, var(--ef-surface)), color-mix(in oklab, var(--ef-el-${e}-fill) 12%, var(--ef-sunken)))`;
}

/**
 * Gold line-work that stands in for a missing illustration: a compass rose inside the crest ring, with small
 * flourishes in the corners. Drawn once per card from a few strokes, so a grid of them stays cheap.
 */
export function CrestMandala({ className }: { className?: string }) {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <svg
      viewBox="0 0 100 125"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      className={cn("absolute inset-0 size-full text-gold-ink", className)}
    >
      <g
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="50" cy="52" r="32" strokeWidth=".7" opacity=".7" />
        <circle cx="50" cy="52" r="27" strokeWidth=".5" opacity=".55" />
        <circle
          cx="50"
          cy="52"
          r="23.5"
          strokeWidth=".35"
          strokeDasharray="1 1.8"
          opacity=".6"
        />
        <circle cx="50" cy="52" r="15" strokeWidth=".5" opacity=".7" />
        {rays.map((angle) => {
          const long = angle % 90 === 0;
          return (
            <path
              key={angle}
              transform={`rotate(${angle} 50 52)`}
              d={long ? "M50 52V15M47.6 30 50 24l2.4 6" : "M50 52V27"}
              strokeWidth={long ? ".55" : ".4"}
              opacity={long ? ".8" : ".55"}
            />
          );
        })}
        <path
          d="M50 22.5 52 28H48z"
          fill="currentColor"
          strokeWidth=".2"
          opacity=".6"
        />
        <path
          d="M50 33 54.2 47.8 69 52 54.2 56.2 50 71 45.8 56.2 31 52 45.8 47.8z"
          strokeWidth=".45"
          opacity=".6"
        />
        {[
          "M7 21C7 12 12 7 21 7M7 14C9 14 11 12 11 10",
          "M93 21C93 12 88 7 79 7M93 14C91 14 89 12 89 10",
          "M7 104C7 113 12 118 21 118M7 111C9 111 11 113 11 115",
          "M93 104C93 113 88 118 79 118M93 111C91 111 89 113 89 115",
        ].map((d) => (
          <path key={d} d={d} strokeWidth=".5" opacity=".55" />
        ))}
      </g>
    </svg>
  );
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
  fallbackSrc,
  initialSize,
  glyphSize,
  glyphPosition = "bottom",
  dim = false,
  frameOpacity = 0.9,
  objectY = 18,
  stage = false,
  load = "lazy",
  className,
  style,
}: {
  name: string;
  element?: string;
  /** "lead" for the one likely Largest Contentful Paint image, "eager" for the rest of the first visible row. */
  load?: "lazy" | "eager" | "lead";
  src?: string | null;
  /** Used when the large rendition is missing, so a form never loses its art to a missing file. */
  fallbackSrc?: string | null;
  initialSize: number;
  glyphSize: number;
  glyphPosition?: "bottom" | "middle";
  /** Grayscale and fade for nothing-owned records and not-owned tiles. */
  dim?: boolean;
  frameOpacity?: number;
  objectY?: number;
  /** Paint the saturated elemental stage behind a cut-out. The symbolic crest stays for forms without art. */
  stage?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const key = elementKey(element);
  const shown = [src, fallbackSrc].find(
    (candidate) => candidate && !failed.includes(candidate),
  );
  const showImage = Boolean(shown);
  const staged = stage && showImage;
  return (
    <span
      aria-hidden="true"
      data-el={staged ? key : undefined}
      className={cn(
        "relative block aspect-[4/5] w-full overflow-hidden rounded-md transition-[filter] duration-base ease-standard",
        staged && "ef-stage",
        className,
      )}
      style={{
        background: staged ? undefined : crestBackground(element, false),
        filter: dim ? "grayscale(.85) brightness(.96)" : undefined,
        ...style,
      }}
    >
      {staged && (
        <svg
          viewBox="0 0 100 125"
          preserveAspectRatio="xMidYMid slice"
          className="absolute inset-0 size-full text-white opacity-45"
        >
          <circle
            cx="50"
            cy="52"
            r="40"
            fill="none"
            stroke="currentColor"
            strokeWidth=".5"
          />
          <circle
            cx="50"
            cy="52"
            r="33"
            fill="none"
            stroke="currentColor"
            strokeWidth=".4"
            strokeDasharray="1 2.2"
          />
          <path
            d="M50 6v8M50 90v8M4 52h8M88 52h8"
            stroke="currentColor"
            strokeWidth=".6"
          />
        </svg>
      )}
      {!staged && <CrestMandala className="opacity-45 dark:opacity-55" />}
      <span
        className={cn(
          "absolute inset-0 grid place-items-center font-serif font-normal opacity-[.62]",
          staged && "hidden",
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
          staged && "hidden",
          glyphPosition === "bottom" ? "bottom-[11%]" : "top-[52%]",
          inkClass[key],
        )}
      />
      {showImage && (
        <Image
          src={shown!}
          unoptimized
          width={160}
          height={160}
          alt=""
          loading={load === "lazy" ? "lazy" : "eager"}
          fetchPriority={load === "lead" ? "high" : undefined}
          decoding="async"
          onError={() => setFailed((list) => [...list, shown!])}
          className={cn(
            "absolute inset-0 size-full object-cover",
            staged && "origin-[50%_40%] scale-[1.1]",
          )}
          style={{
            objectPosition: `50% ${objectY}%`,
            opacity: dim ? 0.86 : 1,
          }}
        />
      )}
      {staged && (
        <span className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-b from-transparent to-[rgba(6,12,24,.32)]" />
      )}
      <span
        className="absolute inset-[3px] rounded-sm border border-border-deco"
        style={{ opacity: frameOpacity }}
      />
    </span>
  );
}

/**
 * Large presentation of a character: the elemental stage, fine concentric rings, a gold frame and the cut-out
 * standing on a soft ground shadow. Without art it keeps the symbolic crest so layout never depends on an image.
 */
export function ArtworkStage({
  name,
  element,
  src,
  fallbackSrc,
  dim = false,
  awakened = false,
  sharedName,
  className,
  children,
}: {
  name: string;
  element?: string;
  src?: string | null;
  fallbackSrc?: string | null;
  dim?: boolean;
  /** Stellar Awakened: the inner frame turns gold. */
  awakened?: boolean;
  /** CSS view-transition-name for the portrait, so it can glide between a tile and this stage. */
  sharedName?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const key = elementKey(element);
  const shown = [src, fallbackSrc].find(
    (candidate) => candidate && !failed.includes(candidate),
  );
  const showImage = Boolean(shown);
  return (
    <div
      data-el={key}
      className={cn("ef-stage relative isolate overflow-hidden", className)}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 100 125"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full text-white opacity-50"
      >
        <circle
          cx="50"
          cy="56"
          r="44"
          fill="none"
          stroke="currentColor"
          strokeWidth=".35"
        />
        <circle
          cx="50"
          cy="56"
          r="33"
          fill="none"
          stroke="currentColor"
          strokeWidth=".3"
          strokeDasharray="1 2.2"
        />
        <circle
          cx="50"
          cy="56"
          r="21"
          fill="none"
          stroke="currentColor"
          strokeWidth=".3"
        />
        <path
          d="M50 4v10M50 98v10M0 56h10M90 56h10"
          stroke="currentColor"
          strokeWidth=".4"
        />
      </svg>
      <span
        data-fx="shine"
        aria-hidden="true"
        className="pointer-events-none absolute -inset-y-[10%] -left-[20%] z-[1] w-[70%] -translate-x-[200%] mix-blend-screen"
        style={{
          background:
            "linear-gradient(100deg,transparent 20%,rgba(255,240,200,.7) 50%,transparent 80%)",
        }}
      />
      <span
        data-fx="halo"
        aria-hidden="true"
        className="pointer-events-none absolute inset-3.5 z-[1] opacity-0"
        style={{
          boxShadow:
            "inset 0 0 0 2px rgba(227,203,143,.9),inset 0 0 60px rgba(227,203,143,.6)",
        }}
      />
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-3.5 border transition-[border-color] duration-slow",
          awakened
            ? "border-[var(--ef-sa)]"
            : "border-[color-mix(in_oklab,var(--ef-gold)_60%,transparent)]",
        )}
      />
      {[
        "left-2.5 top-2.5",
        "right-2.5 top-2.5",
        "left-2.5 bottom-2.5",
        "right-2.5 bottom-2.5",
      ].map((corner) => (
        <span
          key={corner}
          aria-hidden="true"
          className={cn("absolute size-[9px] rotate-45 bg-gold", corner)}
        />
      ))}
      {showImage ? (
        <>
          <span
            aria-hidden="true"
            className="absolute bottom-[7%] left-1/2 h-[5%] w-[56%] -translate-x-1/2 rounded-[50%] bg-black/30 blur-md"
          />
          <Image
            src={shown!}
            unoptimized
            width={960}
            height={960}
            alt=""
            decoding="async"
            onError={() => setFailed((list) => [...list, shown!])}
            data-fx="art"
            className="absolute inset-0 size-full object-contain object-[50%_60%] p-[6%] drop-shadow-[0_10px_18px_rgba(0,0,0,.25)] transition-[filter,opacity] duration-slow"
            style={{
              viewTransitionName: sharedName,
              opacity: dim ? 0.86 : 1,
            }}
          />
        </>
      ) : (
        <span
          aria-hidden="true"
          style={{ viewTransitionName: sharedName }}
          className="absolute left-1/2 top-[44%] grid aspect-square w-[46%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-gold bg-white/15 font-serif text-[clamp(48px,9vw,96px)] leading-none text-[#FFFDF8] shadow-[inset_0_0_0_4px_rgba(255,255,255,.18),0_6px_18px_rgba(0,0,0,.18)]"
        >
          {name.charAt(0).toLocaleUpperCase("en")}
        </span>
      )}
      {children}
    </div>
  );
}
