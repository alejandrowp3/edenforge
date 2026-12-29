import { StyleBadge } from "../../components/codex/controls";
import { PortraitArt } from "../../components/codex/portrait";
import { StarGlyph } from "../../components/icons";
import { cn } from "../../lib/cn";
import { styleLabels, type Form } from "../catalog/schema";

/** As many small portraits per row as fit: four on a phone. */
export const mosaicGrid =
  "m-0 grid list-none gap-1.5 p-0 [grid-template-columns:repeat(auto-fill,minmax(76px,1fr))] md:gap-2 md:[grid-template-columns:repeat(auto-fill,minmax(88px,1fr))]";

const corner =
  "absolute flex h-[18px] items-center rounded-sm bg-plate px-1 font-sans text-[12px] font-semibold leading-none text-text";

/**
 * One character of a mosaic. It shows only what was recorded and disclosed: a full star is awakened, an empty one is
 * someone who could be and is not marked so, and a missing badge says nothing (the key puts the stars in words), and the control or list item around it carries the full sentence for assistive technology.
 */
export function MosaicFace({
  name,
  element,
  src,
  style,
  badges,
  place,
  dim = false,
  children,
}: {
  name: string;
  element?: string;
  src: string | null;
  style?: Form["style"];
  badges?: {
    awakened: boolean | null;
    rarity: number | null;
    points: number | null;
  };
  /** The numeral of the position the character holds in the team being built. */
  place?: string;
  dim?: boolean;
  /** A last line, such as where the character is in the team. */
  children?: React.ReactNode;
}) {
  return (
    <span aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
      <span className="relative block">
        <PortraitArt
          name={name}
          element={element}
          src={src}
          initialSize={28}
          glyphSize={0}
          frameOpacity={0}
          dim={dim}
          className="aspect-square rounded-none"
        />
        {style && (
          <StyleBadge
            style={style}
            label={styleLabels[style]}
            className="absolute left-1 top-1"
          />
        )}
        {place && (
          <span className="absolute right-1 top-1 grid h-6 min-w-6 place-items-center rounded-sm bg-primary-bottom px-1 font-serif text-[14px] font-semibold leading-none text-on-primary">
            {place}
          </span>
        )}
        {badges && badges.awakened !== null && !place && (
          <span
            data-star={badges.awakened ? "awakened" : "not-marked"}
            className={cn(
              corner,
              "right-1 top-1",
              badges.awakened ? "text-gold-ink" : "text-text-2",
            )}
          >
            <StarGlyph size={12} filled={badges.awakened} />
          </span>
        )}
        {badges && badges.rarity !== null && (
          <span className={cn(corner, "bottom-1 left-1")}>
            {badges.rarity}★
          </span>
        )}
        {badges && badges.points !== null && (
          <span className={cn(corner, "bottom-1 right-1 tabular-nums")}>
            {badges.points}
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col gap-0.5 px-1 pb-1.5 pt-1">
        <b className="line-clamp-2 font-serif text-[13px] font-semibold leading-[1.15] text-text [overflow-wrap:anywhere]">
          {name}
        </b>
        {children}
      </span>
    </span>
  );
}

/** What the badges mean, listed only for what the requester disclosed. */
export function MosaicKey({
  disclosure,
}: {
  disclosure: { stellar: boolean; rarity: boolean; points: boolean };
}) {
  if (!disclosure.stellar && !disclosure.points) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-[13px] text-text-2">
      {disclosure.stellar && (
        <span className="inline-flex items-center gap-1">
          <span className="text-gold-ink">
            <StarGlyph size={13} filled />
          </span>
          <span className="sr-only">Full star:</span> Stellar Awakened
        </span>
      )}
      {disclosure.stellar && (
        <span className="inline-flex items-center gap-1">
          <StarGlyph size={13} />
          <span className="sr-only">Empty star:</span> Not marked as awakened
        </span>
      )}
      {disclosure.points && (
        <span>Number on the right: Light or Shadow points</span>
      )}
    </p>
  );
}
