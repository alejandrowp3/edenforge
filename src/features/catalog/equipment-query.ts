import { queryOptions } from "@tanstack/react-query";
import { equipmentSchema, type EquipmentCatalog } from "./equipment.ts";

export const equipmentPath = "/data/equipment.v1.json";

/** The equipment catalog is fetched only when a player opens a picker, and validated before use. */
export const equipmentQuery = queryOptions({
  queryKey: ["equipment-catalog", equipmentPath],
  queryFn: async ({ signal }): Promise<EquipmentCatalog> => {
    const response = await fetch(equipmentPath, { signal });
    if (!response.ok)
      throw new Error("The equipment catalog could not be loaded.");
    return equipmentSchema.parse(await response.json());
  },
  staleTime: "static",
  gcTime: 60 * 60 * 1000,
  refetchOnWindowFocus: false,
  refetchOnMount: false,
  networkMode: "offlineFirst",
  retry: (count) => count === 0 && navigator.onLine,
});
