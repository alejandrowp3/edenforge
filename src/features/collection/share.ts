import {
  collectionSchema,
  maxCollectionBytes,
  type Collection,
} from "./model.ts";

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

async function readBounded(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("The snapshot is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function streamFrom(bytes: Uint8Array<ArrayBuffer>) {
  return new Blob([bytes]).stream();
}

export async function encodeShare(collection: Collection, pageUrl: string) {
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
  const encoded = btoa(base64)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  const link = url.href + sharePrefix + encoded;
  if (link.length > maxUrlLength)
    throw new Error(
      "This collection is too large for a link. Export it as JSON instead.",
    );
  return link;
}

export async function decodeShare(fragment: string): Promise<Collection> {
  if (!fragment.startsWith(sharePrefix))
    throw new Error("This collection link uses an unsupported format.");
  const encoded = fragment.slice(sharePrefix.length);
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
