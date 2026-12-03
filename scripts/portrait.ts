import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { catalogSchema, stableId } from "../src/features/catalog/schema.ts";
import {
  atomicWrite,
  localBundle,
  localPath,
  publicPath,
  readJson,
  versionCatalog,
} from "./catalog-lib.ts";

const maxBytes = 10_000_000;

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      public: { type: "boolean" },
      credit: { type: "string" },
      permission: { type: "string" },
      source: { type: "string" },
    },
  });
  const [rawId, input] = positionals;
  if (positionals.length !== 2 || !values.credit || !values.permission) {
    throw new Error(
      "Usage: pnpm portrait:import <form-id> <file-or-https-url> --credit <creator> --permission <reuse terms> [--source <https-url>] [--public]",
    );
  }
  const id = stableId.parse(rawId);
  const path = values.public ? publicPath : localPath;
  const data = await readJson(path);
  const bundle = values.public ? undefined : localBundle.parse(data);
  const catalog = bundle?.catalog ?? catalogSchema.parse(data);
  const form = catalog.forms.find((entry) => entry.id === id);
  if (!form)
    throw new Error(`Form ${id} does not exist in the selected catalog.`);

  const output = values.public
    ? `public/portraits/${id}.webp`
    : `research/generated/portraits/${id}.webp`;
  if (values.public) {
    for (const ignore of [".gitignore", ".vercelignore"]) {
      const rules = (await readFile(ignore, "utf8")).split(/\r?\n/);
      if (!rules.includes(`!/${output}`)) {
        throw new Error(
          `Allowlist /${output} in ${ignore} after verifying public redistribution permission.`,
        );
      }
    }
  }
  const remote = /^https:\/\//i.test(input);
  if (!remote && /^[a-z]+:\/\//i.test(input))
    throw new Error("Use a local file or a public HTTPS URL.");
  const image = remote ? await download(input) : await localImage(input);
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
  ) {
    throw new Error(
      "Use a supported raster portrait such as PNG, JPEG, WebP or AVIF.",
    );
  }
  const webp = await transformer
    .rotate()
    .resize(160, 160, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
      withoutEnlargement: true,
    })
    .webp({ quality: 84 })
    .toBuffer();
  form.portrait = {
    source: values.source ?? (remote ? input : "local file"),
    credit: values.credit,
    permission: values.permission,
    revision: createHash("sha256").update(webp).digest("hex").slice(0, 16),
  };
  const nextCatalog = versionCatalog(catalog);
  await atomicWrite(output, webp);
  await atomicWrite(
    path,
    JSON.stringify(
      bundle ? { ...bundle, catalog: nextCatalog } : nextCatalog,
      null,
      2,
    ) + "\n",
  );
  console.log(
    `Imported ${id}.webp (${webp.byteLength} bytes) into the ${catalog.scope} catalog.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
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
