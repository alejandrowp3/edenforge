"use client";

import { useContext, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { PortraitArt } from "../../components/codex/portrait";
import { InlineNotice } from "../../components/ui/feedback";
import { catalogQuery } from "../catalog/query";
import { renditionSource } from "../catalog/portrait";
import type { Catalog, Form } from "../catalog/schema";
import { TeamCatalogReference } from "../preview/team-route";
import { Chip } from "./pieces";
import { formAvailability } from "./status";
import type { StrategySnapshot } from "./schema";

/**
 * The catalog behind the requests screens. It is the shared, static query.
 * Whether it failed is reported separately: an inspection has to stay truthful
 * about the snapshot even when the names and portraits cannot be fetched.
 */
export function useRequestsCatalog() {
  const reference = useContext(TeamCatalogReference);
  const query = useQuery({
    ...catalogQuery(reference ?? { url: "", version: "" }),
    enabled: !!reference,
  });
  return {
    data: query.data ?? null,
    failed: !!reference && !query.data && !query.isPending,
  };
}

const awakeningLabel: Record<string, string> = {
  awakened: "Awakened",
  "eligible-not-awakened": "Not awakened",
  "not-awakened-eligibility-unknown": "Not awakened",
  "not-eligible": "No awakening",
  unknown: "Awakening unknown",
};

function elementOf(form: Form) {
  return form.elements[0];
}

function SnapshotTile({
  form,
  snapshot,
  catalog,
}: {
  form: Form;
  snapshot: StrategySnapshot;
  catalog: Catalog;
}) {
  const availability = formAvailability(
    snapshot,
    form.id,
    new Map([[form.id, form]]),
  );
  if (availability.ownership !== "owned") return null;
  const awakening =
    awakeningLabel[availability.awakening] ?? "Awakening unknown";
  return (
    <li className="flex items-center gap-3 rounded-md border border-border bg-surface p-2">
      <span className="size-12 shrink-0 overflow-hidden rounded-md">
        <PortraitArt
          name={form.name}
          element={elementOf(form)}
          src={renditionSource(form, catalog, "thumbnail")}
          initialSize={20}
          glyphSize={12}
          className="size-12"
        />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-sans text-[14px] font-semibold text-text">
          {form.alias ?? form.name}
        </span>
        <span className="font-sans text-[12.5px] text-text-2">
          {awakening}
          {" · "}
          {availability.rarity === null
            ? "Rarity unknown"
            : `${availability.rarity}★`}
          {availability.points !== null && ` · ${availability.points} pts`}
        </span>
      </span>
    </li>
  );
}

/**
 * Exactly the snapshot the server reviewed and will publish, rendered from that
 * value alone. Nothing here is recomputed from the live collection, so what the
 * owner inspects is what confirmation commits.
 */
export function SnapshotInspector({
  snapshot,
  catalog,
  catalogFailed,
  version,
}: {
  snapshot: StrategySnapshot;
  catalog: Catalog | null;
  /** The catalog could not be fetched. The snapshot is still described fully. */
  catalogFailed?: boolean;
  version?: number;
}) {
  const forms = useMemo(() => {
    if (!catalog) return [];
    const byId = new Map(catalog.forms.map((form) => [form.id, form]));
    return snapshot.forms
      .map((entry) => byId.get(entry.formId))
      .filter((form): form is Form => !!form);
  }, [catalog, snapshot]);
  const unknownToCatalog = snapshot.forms.length - forms.length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="font-sans text-[15px] font-semibold text-text">
          Visitors see {snapshot.forms.length}{" "}
          {snapshot.forms.length === 1 ? "form" : "forms"}
        </strong>
        {version !== undefined && <Chip>Snapshot v{version}</Chip>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ["Awakening", snapshot.disclosure.stellar],
            ["Rarity", snapshot.disclosure.rarity],
            ["Points", snapshot.disclosure.points],
          ] as const
        ).map(([label, shown]) => (
          <Chip key={label}>
            {label}: {shown ? "shown" : "unknown"}
          </Chip>
        ))}
      </div>
      <InlineNotice tone="info" live={false}>
        A form that is not listed is only <strong>not shared as owned</strong>.
        Visitors never learn whether you own it. A value you did not disclose
        stays <strong>unknown</strong>, never &ldquo;no&rdquo; and never zero.
      </InlineNotice>
      {snapshot.forms.length === 0 ? (
        <p className="font-sans text-[14px] text-text-2">
          Nothing is shared yet. Record the forms you own in Collection, then
          refresh this snapshot.
        </p>
      ) : !catalog ? (
        catalogFailed ? (
          <InlineNotice tone="warning" title="Names cannot be shown right now">
            The character catalog did not load, so these forms cannot be named
            or pictured here. The snapshot is unaffected: it holds the{" "}
            {snapshot.forms.length}{" "}
            {snapshot.forms.length === 1 ? "form" : "forms"} counted above, with
            exactly the disclosure listed above, and that is what is published.
          </InlineNotice>
        ) : (
          <p role="status" className="font-sans text-[14px] text-text-2">
            Loading the character catalog…
          </p>
        )
      ) : (
        <>
          <ul
            aria-label="Shared forms"
            className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
          >
            {forms.map((form) => (
              <SnapshotTile
                key={form.id}
                form={form}
                snapshot={snapshot}
                catalog={catalog}
              />
            ))}
          </ul>
          {unknownToCatalog > 0 && (
            <p className="font-sans text-[13px] text-text-3">
              {unknownToCatalog}{" "}
              {unknownToCatalog === 1 ? "form is" : "forms are"} shared but not
              in this catalog version. They stay in the snapshot.
            </p>
          )}
        </>
      )}
    </div>
  );
}
