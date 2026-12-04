import { queryOptions } from "@tanstack/react-query";
import { catalogSchema } from "./schema.ts";

export type CatalogReference = { url: string; version: string };

export const catalogQuery = ({ url, version }: CatalogReference) =>
  queryOptions({
    queryKey: ["character-catalog", url, version],
    queryFn: async ({ signal }) => {
      const response = await fetch(url + "?v=" + encodeURIComponent(version), {
        signal,
      });
      if (!response.ok)
        throw new Error("The character catalog could not be loaded.");
      const catalog = catalogSchema.parse(await response.json());
      if (catalog.version !== version)
        throw new Error(
          "The catalog has changed. Refresh EdenForge to load the new version.",
        );
      return catalog;
    },
    staleTime: "static",
    gcTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    networkMode: "offlineFirst",
    retry: (count) => count === 0 && navigator.onLine,
  });
