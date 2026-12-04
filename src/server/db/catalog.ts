import "server-only";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { catalogSchema } from "../../features/catalog/schema.ts";
import type { openDatabase } from "./connection.ts";
import { characterForms, characterIdentities } from "./schema.ts";

export async function seedCatalog(db: ReturnType<typeof openDatabase>["db"]) {
  const file = new URL(
    "../../../public/data/characters.v1.json",
    import.meta.url,
  );
  const catalog = catalogSchema.parse(JSON.parse(await readFile(file, "utf8")));
  if (catalog.scope !== "demo")
    throw new Error("Only the public catalog can be seeded.");

  const identities = new Map<string, typeof characterIdentities.$inferInsert>();
  const forms = catalog.forms.map(({ id, identityId, ...metadata }) => {
    identities.set(identityId, {
      id: identityId,
      alter: metadata.style.startsWith("AC"),
      alignment:
        metadata.lightShadow ?? identities.get(identityId)?.alignment ?? null,
    });
    return { id, identityId, metadata };
  });

  const changed = await db.transaction(async (tx) => {
    // Serializing seed runs avoids intersecting upserts during catalog maintenance.
    await tx.execute(sql`select pg_advisory_xact_lock(729426100)`);
    const seededIdentities = await tx
      .insert(characterIdentities)
      .values([...identities.values()])
      .onConflictDoUpdate({
        target: characterIdentities.id,
        set: { alter: sql`excluded.alter`, alignment: sql`excluded.alignment` },
        setWhere: sql`(${characterIdentities.alter}, ${characterIdentities.alignment}) IS DISTINCT FROM (excluded.alter, excluded.alignment)`,
      })
      .returning({ id: characterIdentities.id });
    const seededForms = await tx
      .insert(characterForms)
      .values(forms)
      .onConflictDoUpdate({
        target: characterForms.id,
        set: {
          identityId: sql`excluded.identity_id`,
          metadata: sql`excluded.metadata`,
        },
        setWhere: sql`(${characterForms.identityId}, ${characterForms.metadata}) IS DISTINCT FROM (excluded.identity_id, excluded.metadata)`,
      })
      .returning({ id: characterForms.id });
    return { identities: seededIdentities.length, forms: seededForms.length };
  });
  return {
    version: catalog.version,
    identities: identities.size,
    forms: forms.length,
    changed,
  };
}
