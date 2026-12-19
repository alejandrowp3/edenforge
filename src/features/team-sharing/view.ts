import { visibleAlias } from "../catalog/display.ts";
import { styleLabels, type Form } from "../catalog/schema.ts";
import { positionNumerals } from "../team-builder/picks.ts";
import { elementOf, formTitle } from "../team-builder/present.ts";
import { sidekickName, sidekickStatus } from "../team-builder/sidekicks.ts";
import type { Build } from "../team-builder/build.ts";
import type { PublicTeam } from "./projection.ts";

export type SlotView = {
  position: number;
  numeral: string;
  intent?: string;
  note?: string;
  /** What the character carries, as published. Absent when the owner left it empty. */
  build?: Build;
  /** Null for an empty position. */
  form: Form | null;
  /** True when the stored form ID is not in the current catalog; the ID itself is kept as written. */
  historical: boolean;
  name: string;
  alias?: string;
  styleLabel?: string;
  historicalLine?: string;
};
export type SidekickView = {
  position: "main" | "sub";
  initial: string;
  name: string;
  detail: string;
};
export type TeamView = {
  name: string;
  purpose?: string;
  strategy: string[];
  front: SlotView[];
  reserve: SlotView[];
  sidekicks: SidekickView[];
  /** The element most assigned forms share, for a faint tint on the public hero. */
  dominantElement?: string;
};

const sentence = (text: string | undefined) => text?.trim() || undefined;

/** Strategy is stored as one plain-text field; blank lines separate paragraphs. */
export function strategyParagraphs(text: string | undefined) {
  return (text ?? "")
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Resolves a public projection against the catalog for display. IDs are never rewritten: an unknown form
 * stays visible as a labelled historical reference and every string is returned as plain text.
 */
export function buildTeamView(
  team: PublicTeam,
  forms: ReadonlyMap<string, Form>,
): TeamView {
  const slots = team.slots.map((slot, position): SlotView => {
    const assigned = slot.assignment;
    const form = assigned ? (forms.get(assigned.formId) ?? null) : null;
    const base = {
      position,
      numeral: positionNumerals[position],
      intent: sentence(slot.intent),
      note: sentence(assigned?.notes),
      build: assigned?.build,
    };
    if (!assigned)
      return { ...base, form: null, historical: false, name: "Empty" };
    if (!form)
      return {
        ...base,
        form: null,
        historical: true,
        name: "Unavailable form",
        historicalLine: `Historical reference “${assigned.formId}” · not in the current catalog`,
      };
    return {
      ...base,
      form,
      historical: false,
      name: form.name,
      alias: visibleAlias(form),
      styleLabel: styleLabels[form.style],
    };
  });
  const counts = new Map<string, number>();
  for (const slot of slots)
    if (slot.form) {
      const element = elementOf(slot.form);
      if (element && element !== "none")
        counts.set(element, (counts.get(element) ?? 0) + 1);
    }
  const dominantElement = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const sidekick = (
    position: "main" | "sub",
    reference: PublicTeam["sidekicks"]["main"],
  ): SidekickView | null => {
    if (!reference) return null;
    const name =
      reference.kind === "user-defined"
        ? reference.name
        : (sidekickName(reference) ?? "Unavailable Sidekick");
    return {
      position,
      initial: name.charAt(0).toLocaleUpperCase("en"),
      name,
      detail:
        reference.kind === "user-defined"
          ? `Custom name${reference.style ? ` · ${reference.style}` : ""} · not in catalog`
          : sidekickStatus(reference),
    };
  };
  return {
    name: team.name,
    purpose: sentence(team.purpose),
    strategy: strategyParagraphs(team.strategyNotes),
    front: slots.slice(0, 4),
    reserve: slots.slice(4),
    sidekicks: [
      sidekick("main", team.sidekicks.main),
      sidekick("sub", team.sidekicks.sub),
    ].filter((value): value is SidekickView => value !== null),
    dominantElement,
  };
}

/** Accessible one-line name for a slot, used by both the owner preview and the public page. */
export const slotTitle = (slot: SlotView) =>
  slot.form ? formTitle(slot.form) : slot.name;
