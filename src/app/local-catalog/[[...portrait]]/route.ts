import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readLocalCatalog } from "../../../features/catalog/local";
import { stableId } from "../../../features/catalog/schema.ts";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ portrait?: string[] }> },
) {
  if (process.env.NODE_ENV !== "development")
    return new Response(null, { status: 404 });
  const { portrait } = await params;
  const catalog = await readLocalCatalog();
  if (!catalog) return new Response(null, { status: 404 });
  if (!portrait)
    return Response.json(catalog, { headers: { "Cache-Control": "no-store" } });
  const [directory, filename] = portrait;
  const match = filename?.match(
    /^([a-z0-9][a-z0-9-]{0,79})(?:\.(card|artwork))?\.webp$/,
  );
  const id = match?.[1];
  if (
    portrait.length !== 2 ||
    directory !== "portraits" ||
    !match ||
    !stableId.safeParse(id).success ||
    !catalog.forms.some((form) => form.id === id && form.portrait)
  ) {
    return new Response(null, { status: 404 });
  }
  try {
    const bytes = await readFile(
      join(process.cwd(), "research", "generated", "portraits", filename),
    );
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
