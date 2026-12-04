"use client";

import { useState } from "react";
import Image from "next/image";
import { cn } from "../../lib/cn";
import { ElementIcon } from "../icons";

/**
 * Framed 4:5 portrait. Shows an authorized portrait when one loads, otherwise the permanent symbolic crest:
 * an element-tinted field with the character initial and element glyph. Never blocks render on the image.
 */
export function FramedPortrait({
  name,
  element,
  src,
  width,
  className,
  grayscale = false,
}: {
  name: string;
  element?: string;
  /** Same-origin portrait URL from the catalog importer, if the form has one. */
  src?: string | null;
  /** Rendered width in px; height follows the 4:5 ratio. Omit to fill the parent width. */
  width?: number;
  className?: string;
  grayscale?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = Boolean(src) && src !== failed;
  const tint = `var(--ef-el-${element ?? "unknown"}-fill)`;
  return (
    <div
      aria-hidden="true"
      style={{
        width,
        ["--tint" as string]:
          tint === "var(--ef-el-unknown-fill)" ? "var(--ef-text-3)" : tint,
      }}
      className={cn(
        "aspect-[4/5] shrink-0 rounded-md border border-border-deco bg-surface p-[3px] shadow-ef-1",
        className,
      )}
    >
      <div
        className={cn(
          "relative size-full overflow-hidden rounded-sm bg-[color-mix(in_oklab,var(--tint)_26%,var(--ef-surface))]",
          grayscale && "grayscale-[.7] opacity-60",
        )}
      >
        {showImage ? (
          <Image
            src={src!}
            unoptimized
            width={160}
            height={160}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(src!)}
            className="absolute inset-0 size-full object-contain object-bottom"
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center">
            <div className="relative grid size-[72%] max-h-[80%] place-items-center rounded-full border border-border-deco/70 bg-surface/70">
              <span className="font-serif text-[clamp(1rem,40cqw,2.25rem)] font-semibold leading-none text-text [container-type:inline-size]">
                {name.charAt(0).toLocaleUpperCase("en")}
              </span>
              <ElementIcon
                element={element}
                size={13}
                className="absolute -bottom-1 -right-1 rounded-full bg-surface p-0.5"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
