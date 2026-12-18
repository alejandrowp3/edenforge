import { useIsLarge } from "../../lib/hooks";
import { ChevronRight, Plus, Check } from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import {
  CollectionStar,
  elementOf,
  labelFor,
  type FormActions,
} from "../../components/codex/forms";
import {
  ElementIcon,
  elementKey,
  elementLabels,
  PathIcon,
  weaponName,
} from "../../components/icons";
import { paths } from "../../components/icon-paths";
import { letterId } from "../../components/codex/navigation";
import { styleShort } from "../../components/codex/controls";
import { type Form, styleLabels } from "../catalog/schema";
import type { ArtworkVariant } from "../catalog/portrait";

export function EditorialIndex({
  sections,
  selected,
  onSelect,
  actions,
  portraitFor,
  owned,
  stellar,
  reserveStar,
  points,
  index,
}: {
  sections: { letter: string; items: Form[] }[];
  selected?: string;
  onSelect: (id: string) => void;
  actions: FormActions;
  portraitFor: (form: Form, variant?: ArtworkVariant) => string | null;
  owned: (id: string) => boolean;
  stellar: (id: string) => boolean | undefined;
  /** Whether rows keep a slot for the awakening star, so the columns stay in one place. */
  reserveStar: boolean;
  points: (id: string) => number | undefined;
  index: Map<string, number>;
}) {
  const large = useIsLarge();
  const forms = sections.flatMap((s) => s.items);
  const active = forms.find((f) => f.id === selected) ?? forms[0];
  const siblings = forms.filter((f) => f.identityId === active.identityId);
  const attunement = (f: Form) =>
    f.lightShadow && (
      <span className="inline-flex items-center gap-1" title={f.lightShadow}>
        <PathIcon
          d={f.lightShadow === "light" ? paths.sun : paths.moon}
          size={15}
        />
        {points(f.identityId) ?? "—"}
      </span>
    );
  const element = (f: Form) => (
    <span className="inline-flex items-center gap-1">
      <ElementIcon element={elementKey(elementOf(f))} size={15} />
      {elementLabels[elementKey(elementOf(f))]}
    </span>
  );
  const seal = (f: Form, full = false) =>
    actions.readOnly ? (
      <span aria-label={owned(f.id) ? "Owned" : "Not owned"} role="img">
        {owned(f.id) ? (
          <Check size={17} aria-hidden />
        ) : (
          <Plus size={17} aria-hidden />
        )}
      </span>
    ) : (
      <button
        type="button"
        className="ef-register"
        aria-pressed={owned(f.id)}
        aria-label={
          (full ? "Plate ownership for " : "Ownership for ") + labelFor(f)
        }
        onClick={() => actions.onToggle(f.id)}
      >
        {owned(f.id) ? (
          <Check size={17} aria-hidden />
        ) : (
          <Plus size={17} aria-hidden />
        )}
        {full && (owned(f.id) ? "Owned" : "Record")}
      </button>
    );
  return (
    <div className="ef-index-layout">
      <div>
        {sections.map(({ letter, items }) => (
          <section
            key={letter}
            id={letterId(letter)}
            tabIndex={-1}
            data-sec={letter}
          >
            {items.map((f) => (
              <div
                className="ef-entry"
                key={f.id}
                data-current={large && active.id === f.id}
              >
                <button
                  type="button"
                  className="ef-selection"
                  aria-label={(large ? "Select " : "Inspect ") + labelFor(f)}
                  aria-pressed={large ? active.id === f.id : undefined}
                  onClick={(event) =>
                    large
                      ? onSelect(f.id)
                      : actions.onDetails(f, event.currentTarget)
                  }
                >
                  <PortraitArt
                    name={f.name}
                    element={elementOf(f)}
                    src={portraitFor(f)}
                    initialSize={21}
                    glyphSize={11}
                    className="size-14 rounded-full"
                  />
                  <span className="min-w-0">
                    <span className="font-serif text-lg">
                      {f.name}
                      {f.style.startsWith("AC") && (
                        <span className="ml-1 font-sans text-[11px] uppercase tracking-widest text-gold-ink">
                          Alter
                        </span>
                      )}
                    </span>
                    <small className="block text-[13px]">
                      {f.alias ?? styleLabels[f.style]}
                    </small>
                  </span>
                  {element(f)}
                  {attunement(f)}
                </button>
                {/* The star is absent for unconfirmed forms; its slot is not, so the columns line up on every row.
                    A shared view with no recorded star anywhere has none to align, so it keeps the room instead. */}
                {reserveStar && (
                  <span className="grid size-11 shrink-0 place-items-center max-[21rem]:empty:hidden">
                    <CollectionStar
                      form={f}
                      stellar={owned(f.id) ? stellar(f.id) : undefined}
                      actions={actions}
                    />
                  </span>
                )}
                {seal(f)}
                <button
                  type="button"
                  className="grid size-11 place-items-center"
                  data-details-id={f.id}
                  aria-label={"Details for " + labelFor(f)}
                  onClick={(event) => actions.onDetails(f, event.currentTarget)}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            ))}
          </section>
        ))}
      </div>
      {large && (
        <aside
          style={
            {
              "--element":
                "var(--ef-el-" + elementKey(elementOf(active)) + "-fill)",
              "--ink": "var(--ef-el-" + elementKey(elementOf(active)) + ")",
            } as React.CSSProperties
          }
          className="ef-plate"
          aria-label="Selected form"
        >
          <div className="flex w-full items-center justify-between text-sm">
            <span className="tracking-widest text-gold-ink">
              PLATE {String((index.get(active.id) ?? 0) + 1).padStart(3, "0")}
            </span>
            {element(active)}
          </div>
          <div className="ef-engraving" data-art={active.id}>
            {["left", "right"].map((side) => (
              <svg
                key={side}
                aria-hidden="true"
                viewBox="0 0 90 240"
                className={"ef-laurel " + side}
                fill="none"
                stroke="currentColor"
              >
                <path d="M85 236Q13 149 12 6" />
                {Array.from({ length: 10 }, (_, i) => (
                  <g
                    key={i}
                    transform={`translate(${13 + i * i * 0.62} ${42 + i * 19}) rotate(${-i * 3.6})`}
                  >
                    <path d="M0 0Q-18 -11 -12 -33Q-1 -16 0 0 M0 0Q2 -23 19 -31Q15 -11 0 0" />
                  </g>
                ))}
              </svg>
            ))}
            <PortraitArt
              key={active.id}
              name={active.name}
              element={elementOf(active)}
              stage
              src={portraitFor(active, "artwork")}
              fallbackSrc={portraitFor(active, "card")}
              initialSize={54}
              glyphSize={24}
              className="aspect-square rounded-full"
            />
            {/* The plate previews; the portrait itself opens the Astrolabe for a pointer. The keyboard already has Details, so this is
                not a second tab stop (focus still lands here when the Astrolabe closes, and shows its ring). */}
            <button
              type="button"
              tabIndex={-1}
              className="absolute inset-0 rounded-full hover:outline-2 hover:outline-offset-2 hover:outline-border-deco focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              aria-label={"Open " + labelFor(active) + " in the Astrolabe"}
              onClick={(event) =>
                actions.onDetails(active, event.currentTarget)
              }
            />
          </div>
          <h2
            aria-live="polite"
            className="font-serif text-[32px] leading-tight"
          >
            {active.name}
          </h2>
          <div className="flex items-center gap-3 text-text-2">
            {active.alias ?? styleLabels[active.style]}{" "}
            {active.weapon && <span>· {weaponName(active.weapon)}</span>}{" "}
            {attunement(active) && <span>·</span>} {attunement(active)}
          </div>
          <div className="flex flex-wrap justify-center">
            {siblings.map((f) => (
              <button
                key={f.id}
                type="button"
                className="h-11 px-4 aria-pressed:border-b-2 aria-pressed:border-owned"
                aria-pressed={f.id === active.id}
                onClick={() => onSelect(f.id)}
              >
                {owned(f.id) ? "✓ " : ""}
                {styleShort[f.style]}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            {seal(active, true)}
            <button
              type="button"
              className="rounded-sm bg-owned px-4 text-on-owned"
              onClick={(event) =>
                actions.onDetails(active, event.currentTarget)
              }
            >
              Details ›
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}
