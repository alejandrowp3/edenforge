"use client";

import type { ReactNode } from "react";
import { Info, Plus } from "lucide-react";
import { crestBackground } from "../../components/codex/portrait";
import {
  ElementIcon,
  ElementLabel,
  PathIcon,
  WeaponIcon,
  elementKey,
  elementLabels,
  weaponName,
} from "../../components/icons";
import { weaponPaths } from "../../components/icon-paths";
import { Button } from "../../components/ui/button";
import { StyleBadge } from "../../components/codex/controls";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import { elementOf } from "../../components/codex/forms";

const elementInk = (key: string) => `var(--ef-el-${elementKey(key)})`;

function Banner({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2.5 rounded-md border border-dashed border-border-control px-3 py-2.5 font-sans text-[13.5px] text-text-2">
      <span className="rounded-[3px] bg-text px-1.5 py-[3px] text-[11px] font-bold tracking-[0.06em] text-canvas">
        FUTURE REFERENCE
      </span>
      {children}
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <h2 className="font-serif text-[20px] font-semibold">{children}</h2>
      <span
        aria-hidden="true"
        className="h-px flex-1 bg-linear-to-r from-border-deco to-transparent opacity-60"
      />
    </div>
  );
}

const eyebrow =
  "font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink";
const panel =
  "flex flex-col gap-3.5 rounded-lg border border-border bg-surface p-[18px]";
const slotLabel =
  "font-sans text-[11.5px] font-semibold uppercase tracking-[0.1em] text-text-3";

/** A fixed, clearly sample selection of real catalog forms. Never read from or written to the player's collection. */
function sampleForms(catalog: Catalog): Form[] {
  const step = Math.max(1, Math.floor(catalog.forms.length / 6));
  return [3, 17, 40, 60, 90].map(
    (n) => catalog.forms[(n * step) % catalog.forms.length],
  );
}

function Crest({
  form,
  width,
  text,
  label,
}: {
  form: Form;
  width?: number;
  text: number;
  label?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className="relative block aspect-[4/5] overflow-hidden"
      style={{ width, background: crestBackground(elementOf(form)) }}
    >
      <span
        className="absolute inset-0 grid place-items-center pb-[16%] font-serif font-semibold opacity-60"
        style={{ fontSize: text, color: elementInk(elementOf(form)) }}
      >
        {form.name.charAt(0)}
      </span>
      <span className="absolute inset-[3px] rounded-sm border border-border-deco opacity-85" />
      {label && (
        <>
          <span className="absolute left-2 top-2 rounded-[3px] bg-plate px-1.5 py-[3px] font-sans text-[11px] font-bold tracking-[0.06em] text-text-2">
            {label}
          </span>
          <StyleBadge
            style={form.style}
            label={styleLabels[form.style]}
            className="absolute right-2 top-2"
          />
        </>
      )}
    </span>
  );
}

export function TeamPreview({ catalog }: { catalog: Catalog }) {
  const forms = sampleForms(catalog);
  const front = [forms[0], forms[1], forms[2], undefined];
  const reserve = [forms[3], undefined];
  const coverage = [
    "fire",
    "water",
    "earth",
    "wind",
    "thunder",
    "shade",
    "crystal",
  ].map((key) => ({
    key,
    n: [...front, ...reserve].filter(
      (form) => form && elementKey(elementOf(form)) === key,
    ).length,
  }));
  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-4 pb-12 pt-5 md:px-6 lg:px-8">
      <Banner>
        Team Builder is not available yet. This is a visual preview. The team,
        notes and sidekick are invented samples; character names come from the
        catalog. Nothing here changes your collection.
      </Banner>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <span className={eyebrow}>Team Builder · sample</span>
          <h1 className="font-serif text-[26px] font-semibold leading-[1.06] lg:text-[34px]">
            Shade Breakers
          </h1>
        </div>
        <Button disabled title="Preview only" className="disabled:opacity-100">
          Duplicate team
        </Button>
      </header>
      <section className="flex flex-col gap-2.5">
        <SectionTitle>Frontline</SectionTitle>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {front.map((form, i) =>
            form ? (
              <div
                key={i}
                className="flex flex-col overflow-hidden rounded-lg border border-border-deco bg-surface shadow-ef-2"
              >
                <Crest form={form} text={48} label={`Front ${i + 1}`} />
                <span className="flex flex-col gap-1 px-3 pb-3 pt-2.5">
                  <span className="truncate font-serif text-[18px] font-semibold leading-[1.15]">
                    {form.name}
                  </span>
                  <span className="flex items-center gap-1.5 font-sans text-[13px] text-text-2">
                    <ElementIcon element={elementOf(form)} />{" "}
                    {elementLabels[elementKey(elementOf(form))]} ·{" "}
                    {weaponName(form.weapon)}
                  </span>
                </span>
              </div>
            ) : (
              <div
                key={i}
                className="flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-lg border-[1.5px] border-dashed border-border-control font-sans text-[14px] font-semibold text-text-2"
              >
                <span className="grid size-10 place-items-center rounded-full border border-border-deco text-gold-ink">
                  <Plus size={18} aria-hidden="true" />
                </span>
                Add companion
                <span className="text-[12.5px] font-medium text-text-3">
                  Front {i + 1}
                </span>
              </div>
            ),
          )}
        </div>
      </section>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="flex flex-col gap-2.5">
          <SectionTitle>Reserve &amp; sidekick</SectionTitle>
          <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
            {reserve.map((form, i) => (
              <div
                key={i}
                className={`flex min-h-[76px] items-center gap-3 rounded-lg border bg-surface py-2 pl-2 pr-3 ${form ? "border-solid border-border-control" : "border-dashed border-border-control"}`}
              >
                {form ? (
                  <Crest form={form} width={48} text={20} />
                ) : (
                  <span className="grid h-[60px] w-12 place-items-center rounded-sm border border-dashed border-border-control text-gold-ink">
                    <Plus size={16} aria-hidden="true" />
                  </span>
                )}
                <span className="flex flex-col gap-0.5">
                  <span className={slotLabel}>Reserve {i + 1}</span>
                  <span
                    className={
                      form
                        ? "font-serif text-[16px] font-semibold"
                        : "font-sans text-[14px] font-semibold text-text-2"
                    }
                  >
                    {form ? form.name : "Empty slot"}
                  </span>
                </span>
              </div>
            ))}
            <div className="flex min-h-[76px] items-center gap-3 rounded-lg border border-border-deco bg-surface py-2 pl-2 pr-3">
              <span
                className="grid size-12 place-items-center rounded-full font-serif text-[18px] font-semibold text-el-wind shadow-[inset_0_0_0_1px_var(--ef-border-deco)]"
                style={{
                  background:
                    "color-mix(in oklab, var(--ef-el-wind-fill) 22%, var(--ef-surface))",
                }}
              >
                M
              </span>
              <span className="flex flex-col gap-0.5">
                <span className={slotLabel}>Sidekick</span>
                <span className="font-serif text-[16px] font-semibold">
                  Mossling
                </span>
                <span className="font-sans text-[12px] text-text-3">
                  Sample sidekick
                </span>
              </span>
            </div>
          </div>
          <label className="mt-2 flex flex-col gap-2">
            <span className="font-serif text-[18px] font-semibold">
              Strategy notes
            </span>
            <textarea
              readOnly
              rows={3}
              defaultValue="Open with the first slot’s buffs, then swap Reserve 1 in for the burst turn. (Sample note)"
              className="resize-y rounded-md border border-border-control bg-surface p-3 font-sans text-[15px] leading-normal"
            />
          </label>
        </section>
        <aside className={panel}>
          <span className="font-serif text-[18px] font-semibold">
            Team summary
          </span>
          <div className="flex flex-col gap-2">
            <span className="font-sans text-[13.5px] font-semibold text-text-2">
              Element coverage
            </span>
            <div className="flex flex-wrap gap-1.5">
              {coverage.map((entry) => (
                <span
                  key={entry.key}
                  title={elementLabels[entry.key]}
                  className="flex h-[30px] items-center gap-[5px] rounded-sm border px-2 font-sans text-[13px] font-semibold tabular-nums"
                  style={{
                    opacity: entry.n ? 1 : 0.4,
                    borderColor: entry.n
                      ? elementInk(entry.key)
                      : "var(--ef-border)",
                  }}
                >
                  <ElementIcon element={entry.key} /> {entry.n}
                </span>
              ))}
            </div>
          </div>
          <div className="flex items-start gap-2.5 rounded-md bg-info-tint px-3 py-2.5 font-sans text-[13.5px] text-text-2">
            <Info
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-info"
            />
            One frontline slot is open. This summary is a sample.
          </div>
        </aside>
      </div>
    </div>
  );
}

const availability = {
  inv: [
    "In inventory",
    "var(--ef-owned-ink)",
    "solid",
    "var(--ef-owned)",
    "var(--ef-owned)",
  ],
  untracked: [
    "Not tracked",
    "var(--ef-unknown-ink)",
    "dashed",
    "var(--ef-border-control)",
    "transparent",
  ],
  missing: [
    "Not owned",
    "var(--ef-missing-ink)",
    "dashed",
    "var(--ef-missing-border)",
    "transparent",
  ],
  bad: [
    "Incompatible",
    "var(--ef-error)",
    "solid",
    "var(--ef-error)",
    "transparent",
  ],
} as const;

export function BuildPreview({ catalog }: { catalog: Catalog }) {
  const form =
    sampleForms(catalog).find((entry) => !entry.style.startsWith("AC")) ??
    sampleForms(catalog)[0];
  const weapon = weaponName(form.weapon);
  const element = elementKey(elementOf(form));
  const equipment = [
    {
      slot: "Weapon",
      name: `Starforged ${weapon}`,
      path: (form.weapon && weaponPaths[form.weapon]?.[1]) || "",
      kind: "inv" as const,
    },
    {
      slot: "Armor",
      name: "Archive Ring",
      path: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0",
      kind: "untracked" as const,
    },
    {
      slot: "Badge",
      name: "Badge of Focus",
      path: "M12 2 4 6v6c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10V6z",
      kind: "missing" as const,
    },
  ];
  const grasta = [
    { type: "Attack", name: "Grasta of Valor", kind: "inv" as const },
    { type: "Life", name: "Grasta of Vigor", kind: "inv" as const },
    { type: "Support", name: "Empty slot", kind: null },
    { type: "Special", name: "Grasta of Echo", kind: "bad" as const },
  ];
  const skills = [
    "Radiant Slash",
    "Gale Step",
    "Crystal Ward",
    "Rally Cry",
    "Starfall",
    "",
  ];
  const ores = [
    ["ATK", 4],
    ["INT", 2],
    ["SPD", 3],
    ["HP", 5],
    ["MP", 1],
  ] as const;
  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-4 pb-12 pt-5 md:px-6 lg:px-8">
      <Banner>
        Character Build is not available yet. This is a visual preview.
        Equipment, grasta, skills and stats are invented samples; weapon types
        come from the catalog. Nothing here changes your collection.
      </Banner>
      <header className="flex flex-wrap items-end gap-[18px]">
        <span className="overflow-hidden rounded-md shadow-ef-2">
          <Crest form={form} width={96} text={40} />
        </span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className={eyebrow}>Character build</span>
          <h1 className="font-serif text-[26px] font-semibold leading-[1.06] lg:text-[34px]">
            {form.name}
          </h1>
          <span className="flex flex-wrap items-center gap-2.5 font-sans text-[13.5px] text-text-2">
            <StyleBadge style={form.style} label={styleLabels[form.style]} />
            <ElementLabel element={element} />
            {form.weapon && (
              <span className="flex items-center gap-[5px]">
                <WeaponIcon weapon={form.weapon} /> {weapon}
              </span>
            )}
          </span>
        </div>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-[22px]">
          <section className="flex flex-col gap-2.5">
            <SectionTitle>Equipment</SectionTitle>
            <div className="grid gap-2.5 md:grid-cols-3">
              {equipment.map((item) => {
                const a = availability[item.kind];
                return (
                  <div
                    key={item.slot}
                    className="flex min-h-[72px] items-center gap-3 rounded-md border border-border bg-surface px-3 py-2.5"
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-sm bg-secondary text-gold-ink shadow-[inset_0_0_0_1px_var(--ef-border-deco)]">
                      <PathIcon d={item.path} size={20} stroke={1.7} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                      <span className={slotLabel}>{item.slot}</span>
                      <span className="truncate font-serif text-[16px] font-semibold">
                        {item.name}
                      </span>
                      <span
                        className="flex items-center gap-[5px] font-sans text-[12.5px] font-semibold"
                        style={{ color: a[1] }}
                      >
                        <span
                          aria-hidden="true"
                          className="size-2.5 rounded-full border-[1.5px]"
                          style={{
                            borderStyle: a[2],
                            borderColor: a[3],
                            background: a[4],
                          }}
                        />
                        {a[0]}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
          <section className="flex flex-col gap-2.5">
            <SectionTitle>Grasta</SectionTitle>
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
              {grasta.map((slot) => {
                const a = slot.kind
                  ? availability[slot.kind]
                  : ([
                      "Choose grasta",
                      "var(--ef-text-3)",
                      "dashed",
                      "var(--ef-border-control)",
                      "transparent",
                    ] as const);
                return (
                  <div
                    key={slot.type}
                    className="flex flex-col items-center gap-2 rounded-md border bg-surface px-2.5 py-3.5 text-center"
                    style={{ borderStyle: a[2], borderColor: a[3] }}
                  >
                    <span
                      aria-hidden="true"
                      className="size-10 rotate-45 rounded-sm border-[1.5px] border-border-deco"
                      style={{
                        borderStyle: a[2],
                        background: slot.kind
                          ? "color-mix(in oklab, var(--ef-gold) 22%, var(--ef-surface))"
                          : "transparent",
                      }}
                    />
                    <span className={slotLabel}>{slot.type}</span>
                    <span className="font-serif text-[15px] font-semibold">
                      {slot.name}
                    </span>
                    <span
                      className="font-sans text-[12.5px] font-semibold"
                      style={{ color: a[1] }}
                    >
                      {a[0]}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
          <section className="flex flex-col gap-2.5">
            <SectionTitle>Skills</SectionTitle>
            <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(200px,1fr))]">
              {skills.map((name, i) => (
                <div
                  key={i}
                  className={`flex min-h-12 items-center gap-2.5 rounded-md border bg-surface py-1.5 pl-1.5 pr-3 ${name ? "border-border-control" : "border-dashed border-border-control"}`}
                >
                  <span className="grid size-[34px] place-items-center rounded-sm bg-secondary font-serif text-[15px] font-semibold text-gold-ink">
                    {i + 1}
                  </span>
                  <span
                    className={`font-sans text-[14px] font-semibold ${name ? "text-text" : "text-text-3"}`}
                  >
                    {name || "Empty skill slot"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
        <aside className={`${panel} gap-4`}>
          <span className="font-serif text-[18px] font-semibold">
            Enhancement
          </span>
          <div className="flex flex-col gap-2.5">
            {ores.map(([key, level]) => (
              <div
                key={key}
                className="grid grid-cols-[44px_1fr_auto] items-center gap-2.5 font-sans text-[13.5px]"
              >
                <span className="font-bold tracking-[0.04em] text-text-2">
                  {key}
                </span>
                <span className="flex gap-1">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <span
                      key={i}
                      className="size-3.5 rotate-45 scale-75 border-[1.5px]"
                      style={{
                        background:
                          i < level ? "var(--ef-gold)" : "transparent",
                        borderColor:
                          i < level
                            ? "var(--ef-gold)"
                            : "var(--ef-border-control)",
                      }}
                    />
                  ))}
                </span>
                <span className="font-semibold tabular-nums text-text-3">
                  Lv {level}/5
                </span>
              </div>
            ))}
          </div>
          <div className="h-px bg-border" />
          <span className="font-serif text-[18px] font-semibold">
            Build check
          </span>
          <div className="flex flex-col gap-2 font-sans text-[13.5px] text-text-2">
            <span className="flex gap-2">
              <span className="text-success">✓</span> Weapon matches {weapon}
            </span>
            <span className="flex gap-2">
              <span className="text-error">✕</span> Special grasta isn’t
              compatible
            </span>
            <span className="flex gap-2">
              <span className="text-unknown-ink">?</span> Armor not tracked, so
              ownership can’t be confirmed
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
