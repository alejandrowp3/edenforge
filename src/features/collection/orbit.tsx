import Image from "next/image";
import { useId, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Maximize2, Plus } from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import { elementOf } from "../../components/codex/forms";
import { styleLabels, type Form } from "../catalog/schema";
import focus from "../catalog/portrait-focus.json";

const ease = [0.22, 0.8, 0.24, 1] as const;

function createSky() {
  let seed = 3165;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return (
    <svg
      className="sky"
      viewBox="0 0 1200 860"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      {Array.from({ length: 214 }, (_, i) => (
        <g
          key={i}
          transform={`translate(${Math.floor(random() * 1200)} ${Math.floor(random() * 860)})`}
          opacity={(0.15 + 0.64 * random()).toFixed(2)}
        >
          {i % 14 ? (
            <circle r={(0.45 + random() * 0.94).toFixed(2)} />
          ) : (
            <path d="M0-5 1-1 4 0 1 1 0 5-1 1-4 0-1-1Z" />
          )}
        </g>
      ))}
    </svg>
  );
}

export const sky = createSky();

export function Dial({ points }: { points?: number }) {
  const id = useId();
  const reduced = useReducedMotion();
  return (
    <motion.svg
      className="wheel"
      viewBox="-305 -305 610 610"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      initial={reduced ? false : { opacity: 0, rotate: -9 }}
      animate={{ opacity: 1, rotate: 0 }}
      transition={{ duration: reduced ? 0 : 0.55, ease }}
    >
      <circle r="291" />
      <circle r="244" />
      <circle r="234" strokeDasharray="1 5" />
      <path
        opacity=".46"
        d="M0-291 291 0 0 291-291 0Z M0-291 90-66 291 0 90 66 0 291-90 66-291 0-90-66Z"
      />
      {Array.from({ length: 12 }, (_, i) => (
        <g key={i} transform={`rotate(${i * 30})`}>
          <path fill="var(--bg)" d="M0-300 6-291 0-282-6-291Z" />
          <path d="M0-244V-219" />
        </g>
      ))}
      <defs>
        <mask id={id}>
          <circle
            stroke="white"
            r="267"
            strokeWidth="26"
            pathLength="255"
            strokeDasharray=".56 .44"
          />
        </mask>
      </defs>
      <g transform="rotate(-90)" strokeWidth="24" mask={`url(#${id})`}>
        <circle r="267" opacity=".29" />
        {points !== undefined && (
          <circle
            className="arc"
            r="267"
            pathLength="255"
            strokeDasharray="255 255"
            strokeDashoffset={255 - points}
          />
        )}
      </g>
    </motion.svg>
  );
}

export type PortraitSource = (
  form: Form,
  variant: "thumbnail" | "artwork" | "card",
) => string | null;

export function Illustration({
  form,
  portraitOf,
  thumbnail = false,
  full = false,
}: {
  form: Form;
  portraitOf: PortraitSource;
  thumbnail?: boolean;
  full?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = [
    portraitOf(form, thumbnail ? "card" : "artwork"),
    portraitOf(form, "thumbnail"),
  ].find((url) => url && !failed.includes(url));
  if (!src)
    return full ? (
      <span>Illustration unavailable</span>
    ) : (
      <PortraitArt
        name={form.name}
        element={elementOf(form)}
        initialSize={thumbnail ? 22 : 72}
        glyphSize={thumbnail ? 14 : 36}
        className="size-full aspect-square rounded-full"
      />
    );
  const key = form.portrait?.revision;
  const [x, y] =
    key && Object.hasOwn(focus, key)
      ? focus[key as keyof typeof focus]
      : [50, 32];
  return (
    <Image
      unoptimized
      draggable={false}
      src={src}
      alt={full ? form.name : ""}
      width={960}
      height={960}
      className={
        full ? "h-[min(72dvh,880px)] w-full object-contain" : undefined
      }
      style={
        full
          ? undefined
          : ({ "--cx": x + "%", "--cy": y + "%" } as CSSProperties)
      }
      onError={() => setFailed((previous) => [...previous, src])}
    />
  );
}

export function Sphere({
  form,
  portraitOf,
  open,
}: {
  form: Form;
  portraitOf: PortraitSource;
  open: () => void;
}) {
  const reduced = useReducedMotion();
  const available = !!portraitOf(form, "artwork");
  return (
    <button
      disabled={!available}
      className="sphere"
      aria-label={
        available ? "View full illustration" : "Illustration unavailable"
      }
      onClick={open}
    >
      <AnimatePresence initial={false}>
        <motion.span
          key={form.id}
          className="glass"
          initial={reduced ? false : { opacity: 0, scale: 1.035 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.25 } }}
          transition={{ duration: reduced ? 0 : 0.32, ease }}
        >
          <Illustration form={form} portraitOf={portraitOf} />
        </motion.span>
      </AnimatePresence>
      {available && (
        <span className="expand">
          <Maximize2 size={17} />
        </span>
      )}
    </button>
  );
}

export function Satellites({
  form,
  siblings,
  portraitOf,
  owned,
  onPick,
}: {
  form: Form;
  siblings: readonly Form[];
  portraitOf: PortraitSource;
  owned: (id: string) => boolean;
  onPick: (form: Form) => void;
}) {
  // Bound the number of mounted portraits even for extended local catalogs.
  const selected = siblings.findIndex((f) => f.id === form.id);
  const start = Math.floor(Math.max(0, selected) / 5) * 5;
  const items = siblings.slice(start, start + 5);
  const n = items.length;
  const span = Math.min(136, (n - 1) * 46);
  return (
    <div className="styles" aria-label="Styles" role="group">
      {items.map((item, i) => {
        const angle =
          ((n === 1 ? 222 : 226 - span / 2 + (i * span) / (n - 1)) * Math.PI) /
          180;
        const held = owned(item.id);
        const Icon = held ? Check : Plus;
        return (
          <button
            key={item.id}
            className={held ? "held" : undefined}
            aria-current={form.id === item.id}
            aria-label={
              styleLabels[item.style] + (held ? " · Owned" : " · Not owned")
            }
            style={{
              left: 50 + 50 * Math.cos(angle) + "%",
              top: 50 + 50 * Math.sin(angle) + "%",
            }}
            onClick={() => onPick(item)}
          >
            <span className="thumb">
              <Illustration form={item} portraitOf={portraitOf} thumbnail />
            </span>
            <b>{item.style}</b>
            <i>
              <Icon size={15} />
            </i>
          </button>
        );
      })}
    </div>
  );
}
