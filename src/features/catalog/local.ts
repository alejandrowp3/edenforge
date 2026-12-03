import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { catalogSchema } from "./schema.ts";

export async function readLocalCatalog() {
  try {
    const path = join(process.cwd(), "research", "generated", "catalog.json");
    const bundle = JSON.parse(await readFile(path, "utf8"));
    return catalogSchema.parse(bundle.catalog);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.error("Local catalog could not be read:", error);
    return null;
  }
}
