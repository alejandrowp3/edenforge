"use client";

import { createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { catalogQuery, type CatalogReference } from "../catalog/query";
import { TeamPreview } from "./previews";

export const TeamCatalogReference = createContext<CatalogReference | null>(
  null,
);

export function TeamRoute() {
  const reference = useContext(TeamCatalogReference);
  if (!reference)
    throw new Error("Missing catalog reference for Team Builder.");
  return <TeamRouteContent reference={reference} />;
}

function TeamRouteContent({ reference }: { reference: CatalogReference }) {
  const query = useQuery(catalogQuery(reference));
  if (query.data) return <TeamPreview catalog={query.data} />;

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-5 md:px-6 lg:px-8">
      <h1 className="font-serif text-3xl">Team Builder</h1>
      {query.isError ? (
        <div className="mt-2 flex items-center gap-3">
          <p role="alert">The character catalog could not be loaded.</p>
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </div>
      ) : (
        <p role="status" className="mt-2 text-text-2">
          Loading the character catalog…
        </p>
      )}
    </div>
  );
}
