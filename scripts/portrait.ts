import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import {
  catalogSchema,
  portraitSchema,
  stableId,
  type Form,
} from "../src/features/catalog/schema.ts";
import {
  atomicWrite,
  localBundle,
  localPath,
  publicPath,
  readJson,
  versionCatalog,
} from "./catalog-lib.ts";

const maxBytes = 10_000_000;
const attributionSchema = portraitSchema.omit({ revision: true });
const manifestSchema = z
  .array(
    z.strictObject({
      sourceId: stableId,
      input: z.string().min(1),
      credit: z.string().optional(),
      permission: z.string().optional(),
      source: z.string().optional(),
    }),
  )
  .min(1)
  .max(400);
const urlPattern = /^[a-z]+:\/\//i;

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      public: { type: "boolean" },
      manifest: { type: "string" },
      credit: { type: "string" },
      permission: { type: "string" },
      source: { type: "string" },
    },
  });
  const [id, input] = positionals;
  if (
    values.manifest
      ? positionals.length || values.public || values.source
      : positionals.length !== 2
  ) {
    throw new Error(
      "Use <form-id> <file-or-https-url> --credit <creator> --permission <reuse terms> [--source <url>] [--public], or --manifest <private-json> with attribution in each entry or shared command flags.",
    );
  }

  const path = values.public ? publicPath : localPath;
  const manifestPath = values.manifest;
  const formId = manifestPath ? undefined : stableId.parse(id);
  const data = await readJson(path);
  const bundle = values.public ? undefined : localBundle.parse(data);
  const catalog = bundle?.catalog ?? catalogSchema.parse(data);
  const jobs = manifestPath
    ? manifestSchema.parse(await readJson(manifestPath)).map((row) => ({
        ...row,
        input: urlPattern.test(row.input)
          ? row.input
          : resolve(dirname(manifestPath), row.input),
        form: catalog.forms.find((form) => form.sourceId === row.sourceId),
      }))
    : [
        {
          input,
          source: values.source,
          form: catalog.forms.find((form) => form.id === formId),
          sourceId: id,
          credit: values.credit,
          permission: values.permission,
        },
      ];

  const ids = new Set<string>();
  const prepared = jobs.map((job) => {
    if (!job.form)
      throw new Error(
        "Form not found in the selected catalog: " + job.sourceId,
      );
    if (ids.has(job.form.id))
      throw new Error("Duplicate portrait for " + job.form.id);
    ids.add(job.form.id);
    const source =
      job.source ?? (urlPattern.test(job.input) ? job.input : "local file");
    const credit = attributionSchema.parse({
      source,
      credit: job.credit ?? values.credit,
      permission: job.permission ?? values.permission,
    });
    return { form: job.form, input: job.input, credit };
  });

  let imported = 0;
  for (const job of prepared) {
    try {
      await importPortrait(job, values.public ?? false);
      imported++;
    } catch (error) {
      console.error(
        job.form.id +
          ": " +
          (error instanceof Error ? error.message : String(error)),
      );
      process.exitCode = 1;
    }
  }
  if (imported > 0) {
    const nextCatalog = versionCatalog(catalog);
    await atomicWrite(
      path,
      JSON.stringify(
        bundle ? { ...bundle, catalog: nextCatalog } : nextCatalog,
        null,
        2,
      ) + "\n",
    );
  }
  console.log(
    "Imported " +
      imported +
      " of " +
      prepared.length +
      " portraits into the " +
      catalog.scope +
      " catalog.",
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

async function importPortrait(
  {
    form,
    input,
    credit,
  }: {
    form: Form;
    input: string;
    credit: Omit<z.infer<typeof portraitSchema>, "revision">;
  },
  publicPortrait: boolean,
) {
  const root = publicPortrait
    ? "public/portraits/"
    : "research/generated/portraits/";
  const outputs = [
    {
      name: "thumbnail",
      path: root + form.id + ".webp",
      width: 160,
      height: 160,
    },
    {
      name: "card",
      path: root + form.id + ".card.webp",
      width: 480,
      height: 600,
    },
    {
      name: "artwork",
      path: root + form.id + ".artwork.webp",
      width: 960,
      height: 960,
    },
  ];
  if (publicPortrait) {
    for (const ignore of [".gitignore", ".vercelignore"]) {
      const rules = (await readFile(ignore, "utf8")).split(/\r?\n/);
      for (const output of outputs) {
        if (!rules.includes("!/" + output.path)) {
          throw new Error(
            "Allowlist /" +
              output.path +
              " in " +
              ignore +
              " after verifying public redistribution permission.",
          );
        }
      }
    }
  }
  if (urlPattern.test(input) && !/^https:\/\//i.test(input))
    throw new Error("Use a local file or a public HTTPS URL.");
  const image = urlPattern.test(input)
    ? await download(input)
    : await localImage(input);
  const transformer = sharp(image, {
    limitInputPixels: 16_000_000,
    failOn: "error",
  });
  const metadata = await transformer.metadata();
  if (
    !metadata.format ||
    !["jpeg", "png", "webp", "avif", "heif", "gif", "tiff"].includes(
      metadata.format,
    )
  )
    throw new Error(
      "Use a supported raster portrait such as PNG, JPEG, WebP or AVIF.",
    );

  let revision = "";
  for (const output of outputs) {
    const webp = await transformer
      .clone()
      .rotate()
      .resize(output.width, output.height, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 84 })
      .toBuffer();
    await atomicWrite(output.path, webp);
    if (output.name === "thumbnail") {
      revision = createHash("sha256").update(webp).digest("hex").slice(0, 16);
    }
    const result = await sharp(webp).metadata();
    console.log(
      form.id +
        " " +
        output.name +
        ": " +
        result.width +
        "x" +
        result.height +
        ", " +
        webp.length +
        " bytes",
    );
  }
  form.portrait = { ...credit, revision };
}

async function localImage(path: string) {
  if ((await stat(path)).size > maxBytes)
    throw new Error("The portrait exceeds 10 MB.");
  return readFile(path);
}

async function download(input: string) {
  const url = new URL(input);
  if (url.username || url.password)
    throw new Error("Use a public image URL without credentials.");
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.body)
    throw new Error(`Portrait download failed (${response.status}).`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("The portrait exceeds 10 MB.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}
