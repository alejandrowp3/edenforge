import {
  collectionSchema,
  maxCollectionBytes,
  type Collection,
} from "./model.ts";

import { decodeShareV2, encodeShareV2, shareV2Prefix } from "./share-v2.ts";
import { encodeMeta, urlSafe } from "./share-meta.ts";

export {
  cleanShareName,
  localDateStamp,
  maxShareName,
  parseShareMeta,
  type ShareMeta,
} from "./share-meta.ts";
import type { ShareMeta } from "./share-meta.ts";
import { readBounded, streamFrom } from "./share-stream.ts";

export const sharePrefix = "#collection=1.";

const maxUrlLength = 6000;

export async function publishShareLink(
  pending: Promise<string>,
  signal: AbortSignal,
  publish: (url: string) => void | Promise<void>,
) {
  const link = await pending;
  if (!signal.aborted) await publish(link);
}

export async function encodeShare(
  collection: Collection,
  pageUrl: string,
  meta?: ShareMeta,
) {
  const forms = Object.fromEntries(
    Object.entries(collection.forms).filter(([, state]) => state.owned),
  );
  const snapshot = collectionSchema.parse({
    version: 1,
    collection: { forms, points: collection.points },
  });
  const input = new TextEncoder().encode(JSON.stringify(snapshot));
  if (input.length > maxCollectionBytes)
    throw new Error(
      "This collection is too large for a link. Export it as JSON instead.",
    );
  const url = new URL(pageUrl);
  // The labels of the link that brought the sharer here say nothing about whoever opens this one.
  url.search = "";
  url.hash = "";
  const compressed = await readBounded(
    streamFrom(input).pipeThrough(new CompressionStream("gzip")),
    maxUrlLength,
  ).catch(() => {
    throw new Error(
      "This collection is too large for a link. Export it as JSON instead.",
    );
  });
  const base64 = Array.from(compressed, (byte) =>
    String.fromCharCode(byte),
  ).join("");
  const encoded = urlSafe(btoa(base64));
  const suffix = meta ? encodeMeta(meta) : "";
  const link = url.href + sharePrefix + encoded + (suffix ? "." + suffix : "");
  if (link.length > maxUrlLength)
    throw new Error(
      "This collection is too large for a link. Export it as JSON instead.",
    );
  return link;
}

/**
 * The link the Share action creates: the compact version 2 form, falling back to the version 1 form when the
 * compact encoder cannot be used (for example an unknown catalog ID or a browser without compression).
 */
export async function createShareLink(
  collection: Collection,
  pageUrl: string,
  meta?: ShareMeta,
) {
  try {
    const link = await encodeShareV2(collection, pageUrl, { meta });
    await decodeShare(new URL(link).hash);
    return link;
  } catch {
    return encodeShare(collection, pageUrl, meta);
  }
}

export async function decodeShare(fragment: string): Promise<Collection> {
  // Version dispatch. Version 1 stays readable for good; version 2 is decoded here but not yet produced by the
  // share action. Anything else is an unknown format.
  if (fragment.startsWith(shareV2Prefix)) return decodeShareV2(fragment);
  if (!fragment.startsWith(sharePrefix))
    throw new Error("This collection link uses an unsupported format.");
  const encoded = fragment.slice(sharePrefix.length).split(".")[0];
  if (
    !encoded ||
    fragment.length > maxUrlLength ||
    !/^[A-Za-z0-9_-]+$/.test(encoded)
  ) {
    throw new Error("This collection link is invalid or too large.");
  }
  try {
    const bytes = Uint8Array.from(
      atob(encoded.replaceAll("-", "+").replaceAll("_", "/")),
      (letter) => letter.charCodeAt(0),
    );
    const decoded = await readBounded(
      streamFrom(bytes).pipeThrough(new DecompressionStream("gzip")),
      maxCollectionBytes,
    );
    return collectionSchema.parse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded)),
    ).collection;
  } catch {
    throw new Error(
      "This collection link is damaged or contains invalid collection data.",
    );
  }
}

/**
 * The data a share link carries: owned forms with their recorded rarity, optionally their awakenings, and the
 * Light/Shadow points of only those characters. Used for both the preview and the generated link so they match.
 */
export function snapshotOf(
  collection: Collection,
  includeAwakenings: boolean,
  identityOf: (formId: string) => string | undefined,
  options = { rarity: true, points: true },
): Collection {
  const forms: Collection["forms"] = {};
  const identities = new Set<string>();
  for (const [id, state] of Object.entries(collection.forms)) {
    if (!state.owned) continue;
    forms[id] = { owned: true };
    if (includeAwakenings && state.stellar !== undefined)
      forms[id].stellar = state.stellar;
    if (options.rarity && state.rarity !== undefined)
      forms[id].rarity = state.rarity;
    const identity = identityOf(id);
    if (identity) identities.add(identity);
  }
  const points = Object.fromEntries(
    Object.entries(collection.points).filter(
      ([id]) => options.points && identities.has(id),
    ),
  );
  return { forms, points };
}
