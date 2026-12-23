"use client";

import { X } from "lucide-react";
import type { Form } from "../catalog/schema";
import {
  ElementIcon,
  WeaponIcon,
  elementLabels,
  weaponName,
} from "../../components/icons";
import { Button } from "../../components/ui/button";
import { FilterChip, SegmentedControl } from "../../components/ui/fields";

export type Ownership = "all" | "owned" | "missing";
export type Sort = "name" | "least";
export type Awakening = "any" | "awakened" | "open";
export type Alignment = "any" | "light" | "shadow";

export type Filters = {
  search: string;
  status: Ownership;
  sort: Sort;
  elements: string[];
  weapons: string[];
  styles: string[];
  awakening: Awakening;
  alignment: Alignment;
};

export const elementOrder = [
  "fire",
  "water",
  "earth",
  "wind",
  "thunder",
  "shade",
  "crystal",
  "none",
];
export const weaponOrder = [
  "sword",
  "katana",
  "ax",
  "lance",
  "staff",
  "bow",
  "fists",
  "hammer",
];
const styleChips = ["NS", "AS", "ES", "Alter"];

export const defaultStatus = (readOnly: boolean): Ownership =>
  readOnly ? "owned" : "all";
export const emptyFilters = (readOnly: boolean): Filters => ({
  search: "",
  status: defaultStatus(readOnly),
  sort: "name",
  elements: [],
  weapons: [],
  styles: [],
  awakening: "any",
  alignment: "any",
});

/** A form's style filter keys: Alter forms match "Alter", and Alter Another Style also matches "AS". */
const styleKeys = (form: Form) =>
  form.style === "AC"
    ? ["Alter"]
    : form.style === "AC AS"
      ? ["Alter", "AS"]
      : [form.style];

export type FormState = {
  owned: boolean;
  awakened?: boolean;
  shared?: boolean;
};

export function matchesForm(
  form: Form,
  filters: Filters,
  term: string,
  state: FormState,
) {
  if (
    term &&
    !`${form.name} ${form.alias ?? ""} ${form.style}`
      .toLocaleLowerCase("en")
      .includes(term)
  )
    return false;
  if (filters.status === "owned" && !state.owned) return false;
  if (filters.status === "missing" && state.owned) return false;
  if (
    filters.elements.length &&
    !form.elements.some((value) => filters.elements.includes(value))
  )
    return false;
  if (
    filters.weapons.length &&
    !(form.weapon && filters.weapons.includes(form.weapon))
  )
    return false;
  if (
    filters.styles.length &&
    !styleKeys(form).some((key) => filters.styles.includes(key))
  )
    return false;
  // "Not yet" lists only forms the catalog confirms as eligible and the player has not awakened.
  if (filters.awakening === "awakened" && !state.awakened) return false;
  if (
    filters.awakening === "open" &&
    (form.stellar !== true ||
      (state.shared ? state.awakened !== false : state.awakened))
  )
    return false;
  if (filters.alignment !== "any" && form.lightShadow !== filters.alignment)
    return false;
  return true;
}

type Chip = { label: string; clear: Partial<Filters> };

export function activeChips(filters: Filters, readOnly: boolean): Chip[] {
  const chips: Chip[] = [];
  const toggle = <K extends "elements" | "weapons" | "styles">(
    key: K,
    value: string,
  ) => ({
    [key]: filters[key].filter((entry) => entry !== value),
  });
  if (filters.status !== defaultStatus(readOnly))
    chips.push({
      label:
        filters.status === "owned"
          ? "Owned"
          : filters.status === "missing"
            ? "Missing"
            : "All forms",
      clear: { status: defaultStatus(readOnly) },
    });
  for (const value of filters.elements)
    chips.push({
      label: elementLabels[value] ?? value,
      clear: toggle("elements", value),
    });
  for (const value of filters.weapons)
    chips.push({ label: weaponName(value), clear: toggle("weapons", value) });
  for (const value of filters.styles)
    chips.push({ label: value, clear: toggle("styles", value) });
  if (filters.awakening !== "any")
    chips.push({
      label:
        filters.awakening === "awakened"
          ? "Awakening recorded"
          : "Not yet awakened",
      clear: { awakening: "any" },
    });
  if (filters.alignment !== "any")
    chips.push({
      label: filters.alignment === "light" ? "Light" : "Shadow",
      clear: { alignment: "any" },
    });
  return chips;
}

const group = "flex flex-col gap-2";
const groupLabel = "font-serif text-[13.5px] font-semibold text-text-2";

function Segment<T extends string>({
  title,
  value,
  options,
  onChange,
  height,
}: {
  title: string;
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
  height?: number;
}) {
  return (
    <div className={group}>
      <span className={groupLabel}>{title}</span>
      <SegmentedControl
        label={title}
        value={value}
        options={options}
        onChange={onChange}
        height={height}
      />
    </div>
  );
}

/** Filter & sort controls. Used inline (xl), in the drawer (640–1279) and in the bottom sheet (<640). */
export function FilterPanelBody({
  filters,
  onChange,
  counts,
  showOwnership,
  showAwakening = true,
  density,
  onDensity,
  overlay,
  onClose,
  onClear,
  clearDisabled,
  presentElements,
  presentWeapons,
}: {
  filters: Filters;
  onChange: (patch: Partial<Filters>) => void;
  counts: { all: number; owned: number; missing: number };
  /** Ownership lives in the toolbar on large screens and in this panel elsewhere. */
  showOwnership: boolean;
  showAwakening?: boolean;
  density?: "compact" | "comfortable";
  onDensity?: (density: "compact" | "comfortable") => void;
  overlay: boolean;
  onClose: () => void;
  onClear: () => void;
  clearDisabled: boolean;
  presentElements: Set<string>;
  presentWeapons: Set<string>;
}) {
  const toggle = (key: "elements" | "weapons" | "styles", value: string) =>
    onChange({
      [key]: filters[key].includes(value)
        ? filters[key].filter((entry) => entry !== value)
        : [...filters[key], value],
    });
  return (
    <>
      {showOwnership && (
        <Segment
          title="Ownership"
          value={filters.status}
          onChange={(status) => onChange({ status })}
          options={[
            { value: "all", label: "All", count: counts.all },
            { value: "owned", label: "Owned", count: counts.owned },
            { value: "missing", label: "Missing", count: counts.missing },
          ]}
        />
      )}
      <Segment
        title="Sort"
        value={filters.sort}
        onChange={(sort) => onChange({ sort })}
        options={[
          { value: "name", label: "Name" },
          { value: "least", label: "Lowest completion" },
        ]}
      />
      {density && onDensity && (
        <Segment
          title="Codex density"
          value={density}
          onChange={onDensity}
          options={[
            { value: "compact", label: "Compact" },
            { value: "comfortable", label: "Comfortable" },
          ]}
        />
      )}
      <fieldset className={`${group} m-0 border-0 p-0`}>
        <legend className={`${groupLabel} mb-2 p-0`}>Element</legend>
        <div className="flex flex-wrap gap-1.5">
          {elementOrder
            .filter((value) => presentElements.has(value))
            .map((value) => (
              <FilterChip
                key={value}
                pressed={filters.elements.includes(value)}
                onClick={() => toggle("elements", value)}
                icon={<ElementIcon element={value} size={15} />}
              >
                {elementLabels[value]}
              </FilterChip>
            ))}
        </div>
      </fieldset>
      <fieldset className={`${group} m-0 border-0 p-0`}>
        <legend className={`${groupLabel} mb-2 p-0`}>Weapon</legend>
        <div className="flex flex-wrap gap-1.5">
          {weaponOrder
            .filter((value) => presentWeapons.has(value))
            .map((value) => (
              <FilterChip
                key={value}
                pressed={filters.weapons.includes(value)}
                onClick={() => toggle("weapons", value)}
                icon={
                  <WeaponIcon
                    weapon={value}
                    size={15}
                    className="text-text-2"
                  />
                }
              >
                {weaponName(value)}
              </FilterChip>
            ))}
        </div>
      </fieldset>
      <fieldset className={`${group} m-0 border-0 p-0`}>
        <legend className={`${groupLabel} mb-2 p-0`}>Style</legend>
        <div className="flex flex-wrap gap-1.5">
          {styleChips.map((value) => (
            <FilterChip
              key={value}
              check
              pressed={filters.styles.includes(value)}
              onClick={() => toggle("styles", value)}
            >
              {value}
            </FilterChip>
          ))}
        </div>
        <p className="mt-2 font-sans text-[12.5px] text-text-3">
          NS Normal Style · AS Another Style · ES Extra Style
        </p>
      </fieldset>
      {showAwakening && (
        <Segment
          title="Stellar Awakening"
          value={filters.awakening}
          onChange={(awakening) => onChange({ awakening })}
          options={[
            { value: "any", label: "Any" },
            { value: "awakened", label: "Recorded" },
            { value: "open", label: "Not yet" },
          ]}
        />
      )}
      <Segment
        title="Light / Shadow"
        value={filters.alignment}
        onChange={(alignment) => onChange({ alignment })}
        options={[
          { value: "any", label: "Any" },
          { value: "light", label: "Light" },
          { value: "shadow", label: "Shadow" },
        ]}
      />
      <div className="mt-auto flex gap-2 pt-1">
        <Button onClick={onClear} disabled={clearDisabled} className="flex-1">
          Clear all
        </Button>
        {overlay && (
          <Button variant="primary" onClick={onClose} className="flex-[2]">
            Show results
          </Button>
        )}
      </div>
    </>
  );
}

/** Removable chips for every active filter, plus Clear all. */
export function ActiveFilters({
  chips,
  onChange,
  onClear,
}: {
  chips: Chip[];
  onChange: (patch: Partial<Filters>) => void;
  onClear: () => void;
}) {
  if (!chips.length) return null;
  return (
    <ul
      className="-mt-1.5 m-0 flex list-none flex-wrap items-center gap-1.5 p-0"
      aria-label="Active filters"
    >
      {chips.map((chip) => (
        <li key={chip.label}>
          <button
            type="button"
            onClick={() => onChange(chip.clear)}
            aria-label={`Remove filter ${chip.label}`}
            className="flex h-8 items-center gap-1.5 rounded-sm border border-selected-border bg-selected pl-[11px] pr-2 font-serif text-[13.5px] font-semibold text-text"
          >
            {chip.label}
            <X size={13} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          onClick={onClear}
          className="h-8 px-2 font-serif text-[13.5px] font-semibold text-gold-ink underline underline-offset-[3px]"
        >
          Clear all
        </button>
      </li>
    </ul>
  );
}
