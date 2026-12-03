import { resolve } from "node:path";
import { z } from "zod";
import { catalogSchema, stableId } from "../src/features/catalog/schema.ts";
import {
  localBundle,
  localPath,
  publicPath,
  normalizeMirror,
  optionalJson,
  readJson,
  atomicWrite,
  versionCatalog,
} from "./catalog-lib.ts";

const [first, second, third] = process.argv.slice(2);

try {
  if (first === "--public") {
    if (!second || resolve(second) === resolve(publicPath))
      throw new Error("Pass a separate normalized public catalog file.");
    const previous = catalogSchema.parse(await readJson(publicPath));
    const catalog = versionCatalog(await readJson(second));
    if (catalog.scope !== "demo")
      throw new Error("Only the public demo scope can be published.");
    for (const old of previous.forms) {
      const current = catalog.forms.find(
        (form) => form.sourceId === old.sourceId || form.id === old.id,
      );
      if (
        !current ||
        current.id !== old.id ||
        current.identityId !== old.identityId
      ) {
        throw new Error(
          `Keep the existing demo form and identity IDs for ${old.id}.`,
        );
      }
    }
    report(previous, catalog);
    await atomicWrite(publicPath, JSON.stringify(catalog, null, 2) + "\n");
  } else {
    const old = await optionalJson(localPath);
    const previous = old === undefined ? undefined : localBundle.parse(old);
    const publicCatalog = catalogSchema.parse(await readJson(publicPath));
    const seed = Object.fromEntries(
      publicCatalog.forms.map(({ sourceId, id, identityId }) => [
        sourceId,
        { id, identityId },
      ]),
    );
    if ((second && second !== "--aliases") || (second && !third))
      throw new Error(
        "Usage: pnpm catalog:update [mirror.json] [--aliases aliases.json]",
      );
    const aliases = third
      ? z.record(stableId, stableId).parse(await readJson(third))
      : undefined;
    const bundle = normalizeMirror(
      await readJson(first ?? "research/collection.json"),
      { ...seed, ...previous?.bindings },
      aliases,
    );
    const previousForms = new Map(
      previous?.catalog.forms.map((form) => [form.id, form]),
    );
    const publicForms = new Map(
      publicCatalog.forms.map((form) => [form.id, form]),
    );
    bundle.catalog.forms.forEach((form) => {
      const portrait = previousForms.get(form.id)?.portrait;
      if (portrait) form.portrait = portrait;
      const ranks = publicForms.get(form.id)?.rarities;
      if (ranks) form.rarities = ranks;
    });
    bundle.catalog.provenance = [
      ...new Set([...bundle.catalog.provenance, ...publicCatalog.provenance]),
    ];
    bundle.catalog = versionCatalog(bundle.catalog);
    report(previous?.catalog, bundle.catalog);
    await atomicWrite(localPath, JSON.stringify(bundle, null, 2) + "\n");
  }
} catch (error) {
  console.error("Catalog update rejected. The previous catalog is unchanged.");
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

function report(
  previous: z.infer<typeof catalogSchema> | undefined,
  current: z.infer<typeof catalogSchema>,
) {
  const old = new Map(previous?.forms.map((form) => [form.id, form]));
  const added = current.forms.filter((form) => !old.has(form.id));
  const changed = current.forms.filter(
    (form) =>
      old.has(form.id) &&
      JSON.stringify(old.get(form.id)) !== JSON.stringify(form),
  );
  const active = new Set(current.forms.map((form) => form.id));
  const removed = [...old.keys()].filter((id) => !active.has(id));
  console.log(
    `${current.forms.length} forms · ${current.version} · ${added.length} new · ${changed.length} changed · ${removed.length} unavailable`,
  );
  if (previous)
    for (const [label, ids] of [
      ["New", added.map(({ id }) => id)],
      ["Changed", changed.map(({ id }) => id)],
      ["Unavailable", removed],
    ] as const) {
      if (ids.length) console.log(`${label}: ${ids.join(", ")}`);
    }
}
