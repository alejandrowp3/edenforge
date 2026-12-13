import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import {
  catalogSchema,
  elements,
  mirrorUrl,
  stableId,
  styles,
  weapons,
} from "../src/features/catalog/schema.ts";

const binding = z.strictObject({ id: stableId, identityId: stableId });
export const localBundle = z.strictObject({
  catalog: catalogSchema,
  bindings: z.record(stableId, binding),
});
export const localPath = "research/generated/catalog.json";
export const publicPath = "public/data/characters.v1.json";

const mirror = z.object({
  catalogVersion: z.string().min(1).max(120),
  characters: z
    .array(
      z.object({
        slug: stableId,
        name: z.string().min(1).max(120),
        style: z.enum(styles),
        alterName: z.string().max(120),
        elements: z.array(z.enum(elements)).max(elements.length),
        weapon: z.enum(weapons),
        armor: z.enum(["ring", "bangle", "necklace"]),
        lightShadow: z.enum(["light", "shadow"]),
        personalities: z.array(z.string().trim().min(1).max(120)).max(40),
        canSA: z.boolean(),
      }),
    )
    .min(1)
    .max(2500),
});

type Bindings = z.infer<typeof localBundle>["bindings"];

export function normalizeMirror(
  input: unknown,
  previous: Bindings = {},
  aliases: Record<string, string> = {},
) {
  const { characters } = mirror.parse(input);
  const bindings: Bindings = { ...previous };
  const reserved = new Set(Object.values(previous).map((entry) => entry.id));
  const present = new Set(characters.map(({ slug }) => slug));
  for (const [slug, oldSlug] of Object.entries(aliases)) {
    if (
      !present.has(slug) ||
      !Object.hasOwn(previous, oldSlug) ||
      present.has(oldSlug) ||
      Object.hasOwn(previous, slug)
    ) {
      throw new Error(`Invalid source alias: ${slug} -> ${oldSlug}`);
    }
    bindings[slug] = previous[oldSlug];
  }
  const identityBySource = new Map<string, string>();
  for (const row of characters) {
    const key = identitySource(row.slug, row.style);
    if (Object.hasOwn(bindings, row.slug)) {
      const known = bindings[row.slug].identityId;
      const existing = identityBySource.get(key);
      if (existing && existing !== known)
        throw new Error(`Conflicting identity IDs for ${key}`);
      identityBySource.set(key, known);
    }
  }
  const stableIdentityIds = new Set([
    ...Object.values(bindings).map((entry) => entry.identityId),
  ]);
  const forms = characters
    .map((row) => {
      const key = identitySource(row.slug, row.style);
      if (!Object.hasOwn(bindings, row.slug)) {
        const id = allocateId(row.slug, reserved);
        const identityId =
          identityBySource.get(key) ?? allocateId(key, stableIdentityIds);
        identityBySource.set(key, identityId);
        bindings[row.slug] = { id, identityId };
      }
      return {
        ...bindings[row.slug],
        sourceId: row.slug,
        name:
          row.style === "NS"
            ? row.name
            : row.name.replace(new RegExp(` ${row.style}$`), ""),
        alias: row.alterName.trim() || undefined,
        style: row.style,
        elements: row.elements,
        weapon: row.weapon,
        armor: row.armor,
        lightShadow: row.lightShadow,
        personalities: row.personalities,
        stellar: row.canSA,
      };
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        styles.indexOf(a.style) - styles.indexOf(b.style),
    );
  return localBundle.parse({
    bindings,
    catalog: versionCatalog({
      schemaVersion: 1,
      version: "pending",
      scope: "local",
      provenance: [mirrorUrl],
      forms,
    }),
  });
}

function identitySource(slug: string, style: (typeof styles)[number]) {
  if (style === "NS") return slug;
  const suffix = "-" + style.toLowerCase().replace(" ", "-");
  if (!slug.endsWith(suffix))
    throw new Error(`Unexpected slug for ${style}: ${slug}`);
  const base = slug.slice(0, -suffix.length);
  return style.startsWith("AC") ? base + "-ac" : base;
}

function allocateId(candidate: string, used: Set<string>) {
  let id = candidate;
  for (let suffix = 2; used.has(id); suffix++)
    id = `${candidate.slice(0, 72)}-${suffix}`;
  used.add(id);
  return id;
}

export function versionCatalog(input: unknown) {
  const catalog = catalogSchema.parse(input);
  const hash = createHash("sha256")
    .update(JSON.stringify({ ...catalog, version: "" }))
    .digest("hex")
    .slice(0, 16);
  return { ...catalog, version: `sha256-${hash}` };
}

export async function readJson(
  path: string,
  maxBytes = 5_000_000,
): Promise<unknown> {
  if ((await stat(path)).size > maxBytes)
    throw new Error(`File exceeds size limit: ${path}`);
  return JSON.parse(await readFile(path, "utf8"));
}

export async function optionalJson(path: string) {
  try {
    return await readJson(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function atomicWrite(path: string, contents: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, contents, { flag: "wx" });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

/**
 * The exact notice lines GD1-A relies on, bound to their forms. `catalog:verify` checks evidence structure, the
 * source host and the "Stellar Awakening Characters:" prefix; these pins add that each quoted line names the
 * intended character and class. Neither check proves the quotation appears in the source document.
 */
export const pinnedStellarLines: Readonly<Record<string, string>> = {
  laclair: "Stellar Awakening Characters: Laclair (Minstrel)",
  zeviro: "Stellar Awakening Characters: Zeviro (Demon Reaper)",
};

export function checkPinnedStellarLines(
  entries: readonly {
    id: string;
    field?: string;
    excerpts?: readonly { text: string }[];
  }[],
) {
  for (const [id, line] of Object.entries(pinnedStellarLines)) {
    const entry = entries.find((e) => e.id === id && e.field === "stellar");
    if (!entry) throw new Error("Missing Stellar evidence for " + id);
    const quoted = (entry.excerpts ?? []).map(({ text }) => text);
    if (!quoted.includes(line))
      throw new Error(`Stellar evidence for ${id} must quote "${line}"`);
    for (const [other, otherLine] of Object.entries(pinnedStellarLines))
      if (other !== id && quoted.includes(otherLine))
        throw new Error(`Stellar evidence for ${id} quotes ${other}'s line`);
  }
}
