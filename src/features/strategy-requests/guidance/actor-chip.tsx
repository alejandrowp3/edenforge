"use client";

import { useState } from "react";
import Image from "next/image";
import { Check } from "lucide-react";
import { cn } from "../../../lib/cn";
import { crestBackground } from "../../../components/codex/portrait";
import type { ActorOption } from "./operations.ts";
import { choiceClass } from "../../../components/ui/fields";

/** Visible name: the character, or the slot when the formation gives no name. */
export function actorName(option: ActorOption) {
  if (option.empty) return `Slot ${option.slot + 1} · empty`;
  return option.name ?? `Slot ${option.slot + 1}`;
}

/** Small round portrait. Without art, or if the image fails, the element crest with the initial stays. */
function ActorAvatar({ option }: { option: ActorOption }) {
  const [failed, setFailed] = useState<string>();
  const src =
    option.portrait && option.portrait !== failed ? option.portrait : undefined;
  const initial = option.empty
    ? ""
    : (option.name?.charAt(0).toLocaleUpperCase("en") ??
      String(option.slot + 1));
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative grid size-[22px] shrink-0 place-items-center overflow-hidden rounded-full font-serif text-[11px] leading-none text-text-2",
        option.empty && "border border-dashed border-border-control",
      )}
      style={
        option.empty
          ? undefined
          : { background: crestBackground(option.element) }
      }
    >
      {initial}
      {src && (
        <Image
          src={src}
          unoptimized
          width={44}
          height={44}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src)}
          className="absolute inset-0 size-full object-cover object-[50%_18%]"
        />
      )}
    </span>
  );
}

const pill =
  "inline-flex max-w-full items-center gap-1.5 rounded-full border font-sans text-[13px] [overflow-wrap:anywhere]";

/**
 * One acting character. Static (reader) by default; with `onToggle` it is a pressed/unpressed toggle button (editor).
 * The accessible name always includes the slot, so two forms of one character stay distinguishable.
 */
export function ActorChip({
  option,
  pressed,
  onToggle,
  disabled,
  className,
}: {
  option: ActorOption;
  pressed?: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const label = actorName(option);
  const slotHint =
    option.empty || !option.name ? null : (
      <span className="sr-only">, slot {option.slot + 1}</span>
    );
  if (!onToggle)
    return (
      <span
        data-actor-slot={option.slot}
        className={cn(
          pill,
          "min-h-[30px] border-border bg-secondary py-1 pl-[3px] pr-2.5 font-medium text-text",
          className,
        )}
      >
        <ActorAvatar option={option} />
        <span className="min-w-0">
          {label}
          {slotHint}
        </span>
      </span>
    );
  return (
    <button
      type="button"
      aria-pressed={pressed === true}
      disabled={disabled}
      onClick={onToggle}
      data-actor-slot={option.slot}
      className={cn(
        pill,
        "min-h-11 rounded-sm py-1.5 pl-1.5 pr-3 text-left font-serif text-[14px] transition-[background-color,border-color] duration-fast motion-reduce:transition-none disabled:opacity-45 lg:min-h-[38px]",
        // A seat with nobody in it keeps the dashed outline of an empty slot.
        option.empty && !pressed
          ? "border-dashed border-border-control bg-surface text-text-2 hover:bg-secondary"
          : choiceClass(pressed === true),
        pressed && "font-semibold",
        className,
      )}
    >
      <ActorAvatar option={option} />
      <span className="min-w-0">
        {label}
        {slotHint}
      </span>
      <Check
        aria-hidden="true"
        size={13}
        strokeWidth={3}
        className={cn(
          "shrink-0 transition-[width,opacity] duration-fast motion-reduce:transition-none",
          pressed ? "w-3.5 opacity-100" : "-ml-1.5 w-0 opacity-0",
        )}
      />
    </button>
  );
}
