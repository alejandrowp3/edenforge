"use client";

import { useContext, useDeferredValue, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDashed } from "lucide-react";
import { StyleBadge } from "../../components/codex/controls";
import { PortraitArt } from "../../components/codex/portrait";
import { Button } from "../../components/ui/button";
import { SealedRegion } from "../../components/ui/skeleton";
import { InlineNotice } from "../../components/ui/feedback";
import { SearchField } from "../../components/ui/fields";
import { catalogQuery } from "../catalog/query";
import { renditionSource } from "../catalog/portrait";
import { styleLabels, type Catalog, type Form } from "../catalog/schema";
import { TeamCatalogReference } from "../preview/team-route";
import {
  inspectSnapshot,
  matchInspected,
  type InspectedForm,
} from "./inspection";
import { charactersLine, CurrentTeam } from "./current-team";
import { Chip } from "./pieces";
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

/**
 * Asks for the catalog again after it failed. The screens that own the query
 * see the answer through their own observer, so recovery needs no new props.
 */
function useCatalogRetry() {
  const reference = useContext(TeamCatalogReference);
  const client = useQueryClient();
  const [retrying, setRetrying] = useState(false);
  if (!reference) return null;
  return {
    retrying,
    retry: async () => {
      setRetrying(true);
      try {
        await client.refetchQueries({
          queryKey: catalogQuery(reference).queryKey,
          exact: true,
        });
      } finally {
        setRetrying(false);
      }
    },
  };
}

/** No catalog at all: every form is still listed, by its identifier. */
const noCatalog: ReadonlyMap<string, Form> = new Map();

const awakeningLabel: Record<string, string> = {
  awakened: "Awakened",
  "awakened-unconfirmed": "Awakened, not confirmed",
  "awakened-not-eligible": "Awakening recorded, catalog lists none",
  "eligible-not-awakened": "Not awakened",
  "not-awakened-eligibility-unknown": "Not awakened",
  "not-eligible": "No awakening",
  unknown: "Awakening unknown",
};

/** Search appears once a snapshot is too long to scan at a glance. */
const searchFrom = 9;

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * One compact row. Every value comes from the snapshot entry; the catalog only
 * names and pictures it. A form the catalog no longer has keeps its row, named
 * by its id and marked in words, never by colour alone.
 */
function SnapshotRow({
  row,
  catalog,
}: {
  row: InspectedForm;
  /** `null`: the catalog is unavailable, so no form can be named here. */
  catalog: Catalog | null;
}) {
  const { availability, form } = row;
  const awakening =
    awakeningLabel[availability.awakening] ?? "Awakening unknown";
  return (
    <li className="flex items-center gap-2.5 rounded-md border border-border bg-surface py-1.5 pl-1.5 pr-2.5 [contain-intrinsic-size:auto_36px] [content-visibility:auto]">
      <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-sm bg-secondary">
        {form && catalog ? (
          <PortraitArt
            name={form.name}
            element={form.elements[0]}
            src={renditionSource(form, catalog, "thumbnail")}
            initialSize={16}
            glyphSize={10}
            className="size-9"
          />
        ) : (
          <CircleDashed
            size={18}
            strokeWidth={1.9}
            aria-hidden="true"
            className="text-text-3"
          />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        {form ? (
          <span className="flex min-w-0 items-baseline gap-1.5">
            <StyleBadge style={form.style} label={styleLabels[form.style]} />
            <span className="min-w-0 font-sans [overflow-wrap:anywhere] text-[14px] leading-[1.3]">
              <span className="font-semibold text-text">{row.name}</span>
              {row.alias && (
                <span className="font-medium text-gold-ink">
                  {" · "}
                  {row.alias}
                </span>
              )}
            </span>
          </span>
        ) : (
          <span className="font-mono [overflow-wrap:anywhere] text-[13px] leading-[1.35] text-text">
            {row.name}
          </span>
        )}
        <span className="font-sans text-[12.5px] leading-[1.35] text-text-2">
          {!form && catalog && (
            <span className="text-warning">Not in this catalog version · </span>
          )}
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
 *
 * Search is a view over it: it decides which rows are listed and nothing else.
 * The count above, the disclosure and the snapshot passed on to confirmation
 * never depend on the query.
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
  const [query, setQuery] = useState("");
  // A long list re-renders behind the keystroke, never in front of it.
  const deferred = useDeferredValue(query);
  const recovery = useCatalogRetry();
  // Without a catalog the snapshot is still listed in full, by identifier:
  // names and portraits are missing, never the forms or their values.
  const byIdentifier = !catalog && !!catalogFailed;
  const rows = useMemo(
    () =>
      catalog
        ? inspectSnapshot(
            snapshot,
            new Map(catalog.forms.map((form) => [form.id, form])),
          )
        : byIdentifier
          ? inspectSnapshot(snapshot, noCatalog)
          : [],
    [catalog, byIdentifier, snapshot],
  );
  const shown = useMemo(() => matchInspected(rows, deferred), [rows, deferred]);
  const total = snapshot.forms.length;
  // Only a loaded catalog can say a form is missing from it.
  const retired = catalog ? rows.filter((row) => !row.form).length : 0;
  const searching = deferred.trim().length > 0;

  return (
    <div className="flex flex-col gap-3">
      {snapshot.team && (
        <section
          aria-label="The team visitors see"
          className="flex flex-col gap-2 border-b border-border pb-3"
        >
          <strong className="font-serif text-[15px] font-semibold text-text">
            The team you use now
          </strong>
          {byIdentifier && (
            <p className="font-sans text-[14px] text-text-2">
              Character names can’t be shown right now, so each one is listed by
              its identifier.
            </p>
          )}
          <CurrentTeam team={snapshot.team} catalog={catalog} />
        </section>
      )}
      {snapshot.characters && (
        <p className="font-sans text-[14px] text-text">
          {total > 0 ? (
            <>
              <strong className="font-semibold">Visitors read:</strong>{" "}
              {charactersLine[snapshot.characters]}
            </>
          ) : (
            "You don’t share any characters, so helpers can use any of them."
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <strong className="font-serif text-[15px] font-semibold text-text">
          Visitors see {plural(total, "form", "forms")}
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
        ).map(([label, disclosed]) => (
          <Chip key={label}>
            {label}: {disclosed ? "shown" : "unknown"}
          </Chip>
        ))}
      </div>
      <InlineNotice tone="info" live={false}>
        A form that is not listed is only <strong>not shared as owned</strong>.
        Visitors never learn whether you own it. A value you did not disclose
        stays <strong>unknown</strong>, never &ldquo;no&rdquo; and never zero.
      </InlineNotice>
      {total === 0 ? (
        <p className="font-sans text-[14px] text-text-2">
          Nothing is shared yet. Record the forms you own in Collection, then
          refresh this snapshot.
        </p>
      ) : !catalog && !byIdentifier ? (
        <SealedRegion message="Loading the character catalog…" />
      ) : (
        <>
          {byIdentifier && (
            <InlineNotice
              tone="warning"
              title="Names cannot be shown right now"
              actions={
                recovery && (
                  <Button
                    onClick={recovery.retry}
                    loading={recovery.retrying}
                    disabled={recovery.retrying}
                  >
                    Try again
                  </Button>
                )
              }
            >
              The character catalog did not load, so each form below is listed
              by its identifier, without a name or portrait. Its awakening,
              rarity and points come from the snapshot itself, which is
              unaffected: this list is exactly what is published.
            </InlineNotice>
          )}
          {total >= searchFrom && (
            <div
              // Escape clears a search first; only an empty search lets it
              // reach the dialog and close it.
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !query) return;
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
              }}
            >
              <SearchField
                value={query}
                onChange={setQuery}
                label="Search shared forms"
                placeholder={
                  byIdentifier ? "Search by identifier" : "Search by name"
                }
              />
            </div>
          )}
          <p
            role="status"
            className="font-sans text-[13px] tabular-nums text-text-2"
          >
            {searching
              ? `${shown.length} of ${plural(total, "shared form", "shared forms")} ${shown.length === 1 ? "matches" : "match"}`
              : `Showing all ${plural(total, "shared form", "shared forms")}`}
            {byIdentifier && !searching && " · by identifier"}
            {retired > 0 &&
              !searching &&
              ` · ${retired} not in the current catalog`}
          </p>
          {shown.length > 0 ? (
            <ul
              aria-label="Shared forms"
              className="grid grid-cols-1 gap-1 md:grid-cols-2"
            >
              {shown.map((row) => (
                <SnapshotRow key={row.formId} row={row} catalog={catalog} />
              ))}
            </ul>
          ) : (
            <p className="font-sans text-[14px] text-text-2">
              No shared form matches &ldquo;{deferred.trim()}&rdquo;. The
              snapshot still holds all {plural(total, "form", "forms")}.
            </p>
          )}
          {retired > 0 && (
            <p className="font-sans text-[13px] text-text-3">
              {retired === 1
                ? "1 form is shared but not in the current catalog."
                : `${retired} forms are shared but not in the current catalog.`}{" "}
              They stay in the snapshot.
            </p>
          )}
        </>
      )}
    </div>
  );
}
