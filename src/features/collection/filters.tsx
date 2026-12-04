"use client";

import { X } from "lucide-react";
import {
  elements,
  styleLabels,
  styles,
  weapons,
  type Form,
} from "../catalog/schema";
import {
  ElementIcon,
  WeaponIcon,
  elementLabels,
  titleCase,
  weaponLabels,
} from "../../components/icons";
import { Button } from "../../components/ui/button";
import { FilterChip, SegmentedControl } from "../../components/ui/fields";
import { DensityControl } from "../../components/codex/navigation";

export const ownershipLabels = {
  all: "All forms",
  owned: "Owned",
  missing: "Missing",
} as const;
export type Ownership = keyof typeof ownershipLabels;

export type Filters = {
  search: string;
  element: string;
  weapon: string;
  style: string;
  ownership: Ownership;
};

export const defaultOwnership = (readOnly: boolean): Ownership =>
  readOnly ? "owned" : "all";
export const emptyFilters = (readOnly: boolean): Filters => ({
  search: "",
  element: "",
  weapon: "",
  style: "",
  ownership: defaultOwnership(readOnly),
});

/** Number of narrowing filters, excluding search (which has its own field) and the default ownership choice. */
export function activeFilterCount(filters: Filters, readOnly: boolean) {
  return (
    [filters.element, filters.weapon, filters.style].filter(Boolean).length +
    (filters.ownership !== defaultOwnership(readOnly) ? 1 : 0)
  );
}

export function matchesText(form: Form, term: string) {
  return (
    !term ||
    `${form.name} ${form.alias ?? ""} ${form.style}`
      .toLocaleLowerCase("en")
      .includes(term)
  );
}

function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-sans text-eyebrow font-semibold uppercase text-gold-ink">
        {title}
      </legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

export function FilterPanelContent({
  forms,
  filters,
  onChange,
  showOwnership,
  density,
  onDensity,
}: {
  forms: readonly Form[];
  filters: Filters;
  onChange: (patch: Partial<Filters>) => void;
  /** Ownership lives in the toolbar on large screens and in this panel elsewhere. */
  showOwnership: boolean;
  density?: "compact" | "comfortable";
  onDensity?: (density: "compact" | "comfortable") => void;
}) {
  const toggle = (key: "element" | "weapon" | "style", value: string) =>
    onChange({ [key]: filters[key] === value ? "" : value });
  return (
    <div className="flex flex-col gap-5">
      {showOwnership && (
        <Group title="Ownership">
          <SegmentedControl
            label="Ownership"
            value={filters.ownership}
            options={(Object.keys(ownershipLabels) as Ownership[]).map(
              (value) => ({ value, label: ownershipLabels[value] }),
            )}
            onChange={(ownership) => onChange({ ownership })}
          />
        </Group>
      )}
      <Group title="Element">
        {elements
          .filter((value) =>
            forms.some((form) => form.elements.includes(value)),
          )
          .map((value) => (
            <FilterChip
              key={value}
              pressed={filters.element === value}
              onClick={() => toggle("element", value)}
              icon={<ElementIcon element={value} size={15} />}
            >
              {elementLabels[value] ?? titleCase(value)}
            </FilterChip>
          ))}
      </Group>
      <Group title="Weapon">
        {weapons
          .filter((value) => forms.some((form) => form.weapon === value))
          .map((value) => (
            <FilterChip
              key={value}
              pressed={filters.weapon === value}
              onClick={() => toggle("weapon", value)}
              icon={<WeaponIcon weapon={value} size={15} />}
            >
              {weaponLabels[value] ?? titleCase(value)}
            </FilterChip>
          ))}
      </Group>
      <Group title="Style">
        {styles
          .filter((value) => forms.some((form) => form.style === value))
          .map((value) => (
            <FilterChip
              key={value}
              pressed={filters.style === value}
              onClick={() => toggle("style", value)}
            >
              {styleLabels[value]}
            </FilterChip>
          ))}
      </Group>
      {density && onDensity && (
        <Group title="Codex density">
          <DensityControl density={density} onDensity={onDensity} />
        </Group>
      )}
    </div>
  );
}

/** Removable chips for every active filter, plus Clear all. */
export function ActiveFilters({
  filters,
  readOnly,
  onChange,
  onClear,
}: {
  filters: Filters;
  readOnly: boolean;
  onChange: (patch: Partial<Filters>) => void;
  onClear: () => void;
}) {
  const chips: [string, string, Partial<Filters>][] = [];
  if (filters.ownership !== defaultOwnership(readOnly))
    chips.push([
      "Ownership",
      ownershipLabels[filters.ownership],
      { ownership: defaultOwnership(readOnly) },
    ]);
  if (filters.element)
    chips.push([
      "Element",
      elementLabels[filters.element] ?? titleCase(filters.element),
      { element: "" },
    ]);
  if (filters.weapon)
    chips.push([
      "Weapon",
      weaponLabels[filters.weapon] ?? titleCase(filters.weapon),
      { weapon: "" },
    ]);
  if (filters.style)
    chips.push([
      "Style",
      styleLabels[filters.style as keyof typeof styleLabels],
      { style: "" },
    ]);
  if (filters.search)
    chips.push(["Search", `“${filters.search}”`, { search: "" }]);
  if (!chips.length) return null;
  return (
    <ul
      className="flex flex-wrap items-center gap-2"
      aria-label="Active filters"
    >
      {chips.map(([kind, label, patch]) => (
        <li key={kind}>
          <button
            type="button"
            onClick={() => onChange(patch)}
            aria-label={`Remove ${kind} filter: ${label}`}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-control bg-surface py-1 pl-3 pr-2 font-sans text-label font-semibold text-text-2 hover:bg-secondary"
          >
            {label}
            <X size={14} aria-hidden="true" />
          </button>
        </li>
      ))}
      <li>
        <Button variant="tertiary" onClick={onClear} className="min-h-9">
          Clear all
        </Button>
      </li>
    </ul>
  );
}
