"use client";

import { memo, useState } from "react";
import Image from "next/image";
import {
  Axe,
  Check,
  Circle,
  Feather,
  Flame,
  Gem,
  Hammer,
  Info,
  Plus,
  Sparkles,
  Swords,
  Waves,
  Wind,
  Zap,
  Moon,
  Mountain,
  Crosshair,
} from "lucide-react";
import { clsx } from "clsx";
import { styleLabels, type Form } from "../catalog/schema";
import type { FormProgress } from "./model";

export const elementLabels: Record<string, string> = { none: "Non-elemental" };
export const weaponLabels: Record<string, string> = { ax: "Axe" };
export const titleCase = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);
const elementIcons = {
  fire: Flame,
  water: Waves,
  wind: Wind,
  earth: Mountain,
  thunder: Zap,
  shade: Moon,
  crystal: Gem,
  none: Feather,
};
const weaponIcons = {
  sword: Swords,
  katana: Swords,
  lance: Swords,
  ax: Axe,
  bow: Crosshair,
  fists: Swords,
  hammer: Hammer,
  staff: Sparkles,
};

export const CharacterCard = memo(function CharacterCard({
  form,
  progress,
  points,
  portraitRoot,
  revision,
  onDetails,
  onToggle,
}: {
  form: Form;
  progress?: FormProgress;
  points?: number;
  portraitRoot: string;
  revision: string;
  onDetails: (form: Form) => void;
  onToggle?: (id: string) => void;
}) {
  const owned = progress?.owned ?? false;
  const supportedStellar =
    form.stellar === true ||
    (form.stellar === undefined && progress?.stellar === true);
  const awakened = supportedStellar && owned && progress?.stellar === true;
  const displayName =
    form.alias && form.style.startsWith("AC") ? form.alias : form.name;
  const element =
    form.elements.find((value) => value !== "none") ?? form.elements[0];
  const ElementIcon = elementIcons[element ?? "none"];
  const WeaponIcon = form.weapon ? weaponIcons[form.weapon] : null;
  const portrait = form.portrait
    ? `${portraitRoot}/${form.id}.webp?v=${revision}`
    : null;
  const [failedPortrait, setFailedPortrait] = useState<string | null>(null);

  return (
    <article
      className={clsx("character", owned && "is-owned")}
      aria-label={displayName + " · " + styleLabels[form.style]}
    >
      <div className="character-art" data-element={element}>
        <div className="character-orbit" aria-hidden="true" />
        {portrait && portrait !== failedPortrait ? (
          <Image
            src={portrait}
            unoptimized
            width={160}
            height={160}
            loading="lazy"
            alt=""
            className="portrait"
            onError={() => setFailedPortrait(portrait)}
          />
        ) : (
          <ElementIcon
            aria-hidden="true"
            className="emblem"
            strokeWidth={1.25}
          />
        )}
        <span className="style-badge" title={styleLabels[form.style]}>
          {form.style}
        </span>
        {supportedStellar && (
          <span
            className={clsx("stellar-badge", awakened && "is-awakened")}
            title={
              awakened ? "Stellar Awakened" : "Stellar Awakening available"
            }
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>SA</span>
            <span className="sr-only">
              {awakened
                ? " · Stellar Awakened"
                : " · Stellar Awakening available"}
            </span>
          </span>
        )}
      </div>
      <div className="card-body">
        <div className="card-heading">
          <h3>{displayName}</h3>
          <button
            type="button"
            className="icon-button card-info"
            aria-label={`Details for ${displayName} · ${styleLabels[form.style]}`}
            onClick={() => onDetails(form)}
          >
            <Info size={17} />
          </button>
        </div>
        <div className="card-meta">
          <span>
            <ElementIcon size={13} aria-hidden="true" />
            {element
              ? (elementLabels[element] ?? titleCase(element))
              : "Element unverified"}
          </span>
          {form.weapon && WeaponIcon && (
            <span>
              <WeaponIcon size={13} aria-hidden="true" />
              {weaponLabels[form.weapon] ?? titleCase(form.weapon)}
            </span>
          )}
        </div>
        {owned && (progress?.rarity !== undefined || points !== undefined) && (
          <p className="card-progress">
            {[
              progress?.rarity === undefined ? "" : `${progress.rarity}★`,
              points === undefined
                ? ""
                : `${form.lightShadow ? titleCase(form.lightShadow) : "Light / Shadow"} ${points}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {onToggle ? (
          <button
            className="ownership-button"
            aria-label={`Ownership for ${displayName} · ${styleLabels[form.style]}`}
            aria-pressed={owned}
            onClick={() => onToggle(form.id)}
          >
            {owned ? (
              <Check size={16} aria-hidden="true" />
            ) : (
              <Plus size={16} aria-hidden="true" />
            )}
            {owned ? "Owned" : "Add to collection"}
          </button>
        ) : (
          <p className="ownership-label">
            {owned ? (
              <Check size={16} aria-hidden="true" />
            ) : (
              <Circle size={14} aria-hidden="true" />
            )}
            {owned ? "Owned" : "Missing"}
          </p>
        )}
      </div>
    </article>
  );
});
