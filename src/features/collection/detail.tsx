"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { BookOpen, ChevronLeft, ChevronRight, Circle, Gem } from "lucide-react";
import { elementOf, type FormActions } from "../../components/codex/forms";
import { Dialog } from "../../components/dialog";
import { IconButton } from "../../components/ui/button";
import {
  ElementLabel,
  StarGlyph,
  ArmorIcon,
  WeaponIcon,
  elementKey,
  titleCase,
  weaponName,
} from "../../components/icons";
import { cn } from "../../lib/cn";
import { play, pop, reducedMotion } from "../../lib/fx";
import { visibleAlias } from "../catalog/display";
import { isAlter } from "./identities";
import { styleLabels, type Form } from "../catalog/schema";
import type { FormProgress } from "./model";
import type { DetailEdit } from "./edits";
import type { SharePrivacy } from "./hosted-share";
import { CatalogFacts } from "./dialogs";
import {
  sky,
  Dial,
  Illustration,
  Sphere,
  Satellites,
  type PortraitSource,
} from "./orbit";
import { nightSky } from "./night-sky";
import {
  type EditorCloud,
  Meter,
  PointsEditor,
  Progression,
  RecordEditor,
} from "./progression";
import "./astrolabe.css";

type Panel = "catalog" | "art" | "points" | "stellar" | "rarity";

export function CharacterDetail({
  form,
  siblings,
  counterpart,
  progressOf,
  portraitOf,
  actions,
  position,
  canStep,
  backLabel,
  onBack,
  onStep,
  onPick,
  points,
  onUpdate,
  editorCloud,
  shared,
  privacy,
  provenance,
}: {
  form: Form;
  counterpart?: Form;
  siblings: readonly Form[];
  progressOf: (id: string) => FormProgress | undefined;
  portraitOf: PortraitSource;
  actions: FormActions;
  position: string;
  canStep: boolean;
  backLabel: string;
  onBack: () => void;
  onStep: (direction: 1 | -1) => void;
  onPick: (form: Form) => void;
  points?: number;
  onUpdate?: (edit: DetailEdit) => boolean;
  editorCloud?: EditorCloud;
  shared: boolean;
  privacy?: SharePrivacy;
  provenance: readonly string[];
}) {
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const progress = progressOf(form.id);
  const owned = (id: string) => !!progressOf(id)?.owned;
  const editable = !actions.readOnly && !!onUpdate;
  const canEdit = editable && siblings.some((f) => owned(f.id));
  const verified =
    progress?.owned && progress.stellar === true && form.stellar === true;
  const visibility = { shared, privacy };
  const element = elementKey(elementOf(form));
  const alias = visibleAlias(form);
  const previous = useRef({ id: form.id, owned: progress?.owned, verified });
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    play(
      root.current?.querySelector(".scene"),
      [
        { opacity: 0, transform: "translateY(10px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 380, easing: "cubic-bezier(.22,.8,.24,1)" },
    );
  }, []);
  useEffect(() => {
    const last = previous.current;
    previous.current = { id: form.id, owned: progress?.owned, verified };
    const target = (selector: string) => root.current?.querySelector(selector);
    const animate = (selector: string, frames: Keyframe[], duration: number) =>
      play(target(selector), frames, {
        duration,
        easing: "cubic-bezier(.22,.8,.24,1)",
      });
    if (last.id !== form.id) {
      if (document.activeElement === document.body)
        title.current?.focus({ preventScroll: true });
      animate(
        "article",
        [
          { opacity: 0.36, transform: "translateY(5px)" },
          { opacity: 1, transform: "none" },
        ],
        220,
      );
      return;
    }
    if (!editable || reducedMotion()) return;
    if (!!last.owned !== !!progress?.owned) {
      pop(target(".nodes .glyph"));
      pop(target(".styles [aria-current=true] i"));
    }
    if (!last.verified && verified) {
      animate(
        ".lit svg",
        [
          { transform: "scale(.65) rotate(-35deg)" },
          { transform: "scale(1.45)" },
          { transform: "none" },
        ],
        520,
      );
      animate(
        ".halo",
        [
          { opacity: 0, transform: "scale(.9)" },
          { opacity: 0.95, offset: 0.3 },
          { opacity: 0, transform: "scale(1.29)" },
        ],
        670,
      );
    }
  }, [form.id, progress?.owned, verified, editable]);

  return (
    <>
      <div
        ref={root}
        role="region"
        aria-label={`${form.name}, details`}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || panel) return;
          if (event.key === "Escape") onBack();
          if (
            canStep &&
            (event.key === "ArrowLeft" || event.key === "ArrowRight")
          ) {
            event.preventDefault();
            title.current?.focus({ preventScroll: true });
            onStep(event.key === "ArrowLeft" ? -1 : 1);
          }
          if (
            siblings.length > 1 &&
            (event.key === "ArrowDown" || event.key === "ArrowUp")
          ) {
            event.preventDefault();
            const i = siblings.findIndex((f) => f.id === form.id);
            const next =
              (i + (event.key === "ArrowDown" ? 1 : -1) + siblings.length) %
              siblings.length;
            onPick(siblings[next]);
            requestAnimationFrame(() =>
              root.current
                ?.querySelector<HTMLButtonElement>(
                  ".styles [aria-current=true]",
                )
                ?.focus(),
            );
          }
        }}
        className="ef-astrolabe absolute inset-0 z-30 overflow-y-auto overflow-x-hidden overscroll-contain"
      >
        <section
          className={cn(
            form.lightShadow === "shadow"
              ? "affinity-shadow"
              : "affinity-light",
            verified && "awakened",
          )}
          style={
            {
              "--element": `var(--ef-el-${element}-fill,var(--tone))`,
            } as CSSProperties
          }
        >
          {nightSky}
          {sky}
          <div className="bar">
            <button className="link" aria-label={backLabel} onClick={onBack}>
              <ChevronLeft size={19} />
              <span>{backLabel}</span>
            </button>
            <div className="tools">
              {counterpart && (
                <button
                  className="link counterpart"
                  title="Switch identity · separate points"
                  onClick={() => onPick(counterpart)}
                >
                  {isAlter(counterpart) ? "Alter" : "Original"}
                </button>
              )}
              <button className="link" onClick={() => setPanel("catalog")}>
                <BookOpen size={19} />
                Catalog
              </button>
              <IconButton
                className="symbol"
                label="Previous character"
                disabled={!canStep}
                onClick={() => onStep(-1)}
              >
                <ChevronLeft size={19} />
              </IconButton>
              <IconButton
                className="symbol"
                label="Next character"
                disabled={!canStep}
                onClick={() => onStep(1)}
              >
                <ChevronRight size={19} />
              </IconButton>
            </div>
          </div>
          <div className="scene">
            <div className="orbit">
              <Dial key={form.identityId} points={points} />
              <Sphere
                form={form}
                portraitOf={portraitOf}
                open={() => setPanel("art")}
              />
              {verified && editable && (
                <div className="halo" aria-hidden="true" />
              )}
              <Satellites
                form={form}
                siblings={siblings}
                portraitOf={portraitOf}
                owned={owned}
                onPick={onPick}
              />
              <Meter
                form={form}
                value={points}
                canEdit={canEdit}
                visibility={visibility}
                individual={siblings.length === 1}
                open={() => setPanel("points")}
              />
            </div>
            <article>
              <small>
                Sidereal Atlas{" "}
                {position && (
                  <>
                    <i />
                    {position}
                  </>
                )}
              </small>
              <h1 ref={title} tabIndex={-1} aria-live="polite">
                {form.name}
              </h1>
              <div className="style">
                <StarGlyph size={15} filled />
                {styleLabels[form.style]}
                {alias ? " · " + alias : ""}
              </div>
              <div className="facts">
                {form.elements.map((el) => (
                  <ElementLabel key={el} element={el} size={19} />
                ))}
                {form.weapon && (
                  <span>
                    <WeaponIcon size={19} weapon={form.weapon} />
                    {weaponName(form.weapon)}
                  </span>
                )}
                {form.armor && (
                  <span>
                    <ArmorIcon
                      armor={form.armor}
                      size={18}
                      fallback={
                        form.armor === "necklace" ? (
                          <Gem size={18} />
                        ) : form.armor === "ring" ? (
                          <svg
                            width="19"
                            height="19"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.6"
                          >
                            <circle cx="12" cy="14" r="7.5" />
                            <path d="M12 6 8.5 3 10 1.5h4L15.5 3Z" />
                          </svg>
                        ) : (
                          <Circle size={16} />
                        )
                      }
                    />
                    {titleCase(form.armor)}
                  </span>
                )}
              </div>
              <Progression
                form={form}
                progress={progress}
                visibility={visibility}
                edit={editable ? setPanel : undefined}
                toggle={editable ? () => actions.onToggle(form.id) : undefined}
              />
            </article>
          </div>
        </section>
      </div>
      {panel === "catalog" && (
        <Dialog
          title="Catalog"
          eyebrow={form.name + " · " + form.style}
          onClose={close}
        >
          <CatalogFacts form={form} />
          <details>
            <summary className="cursor-pointer text-gold-ink">
              Catalog sources
            </summary>
            {provenance.map((url) => (
              <a
                key={url}
                href={url}
                className="block wrap-anywhere py-1 text-small underline"
              >
                {url}
              </a>
            ))}
          </details>
        </Dialog>
      )}
      {panel === "art" && (
        <Dialog
          title={form.name}
          eyebrow={styleLabels[form.style]}
          onClose={close}
          wide
        >
          <Illustration form={form} portraitOf={portraitOf} full />
        </Dialog>
      )}
      {panel === "points" && onUpdate && (
        <PointsEditor
          form={form}
          siblings={siblings}
          value={points}
          enabled={canEdit}
          close={close}
          cloud={editorCloud}
          save={(value) =>
            onUpdate({
              kind: "points",
              identityId: form.identityId,
              siblings,
              points: value,
            })
          }
        />
      )}
      {(panel === "rarity" || panel === "stellar") && onUpdate && (
        <RecordEditor
          field={panel}
          progress={progress}
          form={form}
          close={close}
          cloud={editorCloud}
          rank={(rarity) =>
            onUpdate({ kind: "details", id: form.id, patch: { rarity } })
          }
          stellar={(value) =>
            value === false
              ? onUpdate({
                  kind: "details",
                  id: form.id,
                  patch: { stellar: false },
                })
              : actions.onAwaken(form.id, value === true)
          }
        />
      )}
    </>
  );
}
