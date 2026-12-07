"use client";

import { createContext, lazy, Suspense, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { catalogQuery, type CatalogReference } from "../catalog/query";

export const TeamCatalogReference = createContext<CatalogReference | null>(
  null,
);

function Pending({ children }: { children: string }) {
  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-5 md:px-6 lg:px-8">
      <h1 className="font-serif text-3xl">Team Builder</h1>
      <p role="status" className="mt-2 text-text-2">
        {children}
      </p>
    </div>
  );
}

// The editor, roster and rules are fetched when /teams opens, not with the Collection.
const TeamWorkspace = lazy(() => import("../team-builder/workspace"));

export function TeamRoute({
  cloudTeams = false,
  sharing = false,
}: {
  cloudTeams?: boolean;
  sharing?: boolean;
}) {
  const reference = useContext(TeamCatalogReference);
  if (!reference)
    throw new Error("Missing catalog reference for Team Builder.");
  return (
    <TeamRouteContent
      reference={reference}
      cloudTeams={cloudTeams}
      sharing={sharing}
    />
  );
}

function TeamRouteContent({
  reference,
  cloudTeams,
  sharing,
}: {
  reference: CatalogReference;
  cloudTeams: boolean;
  sharing: boolean;
}) {
  const query = useQuery(catalogQuery(reference));
  if (query.data)
    return (
      <Suspense fallback={<Pending>Opening Team Builder…</Pending>}>
        <TeamWorkspace
          catalog={query.data}
          cloudTeams={cloudTeams}
          sharing={sharing}
        />
      </Suspense>
    );

  if (query.isError)
    return (
      <div className="mx-auto w-full max-w-[1180px] px-4 py-5 md:px-6 lg:px-8">
        <h1 className="font-serif text-3xl">Team Builder</h1>
        <div className="mt-2 flex items-center gap-3">
          <p role="alert">The character catalog could not be loaded.</p>
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </div>
      </div>
    );
  return <Pending>Loading the character catalog…</Pending>;
}
