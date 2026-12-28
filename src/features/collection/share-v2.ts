import { stableId } from "../catalog/schema.ts";
import {
  collectionSchema,
  type Collection,
  type FormProgress,
} from "./model.ts";
import { currentDictionary, shareDictionaries } from "./share-dictionary.ts";
import { readBounded, streamFrom } from "./share-stream.ts";
import { encodeMeta, type ShareMeta } from "./share-meta.ts";

/**
 * Compact Guest links, format version 2. Specification: docs/guest-links-v2.md.
 *
 * Release A: this module decodes v2 links and can encode them for tests and benchmarks. The share action still
 * produces v1 links; nothing here is called by it.
 */
export const shareV2Prefix = "#collection=2.";

export const v2Limits = Object.freeze({
  /** Characters in the fragment, the same cap as v1. */
  fragment: 6000,
  /** Bytes in the decoded frame (6000 base64url characters decode to at most 4500 bytes). */
  frame: 4500,
  /** Bytes in the body after inflating. */
  body: 32 * 1024,
  /** Form slots and identity slots, each. */
  slots: 4096,
  /** Escaped form IDs, and separately escaped point IDs. */
  escapes: 64,
  /** Bytes in an escaped ID (the stable ID limit). */
  idLength: 80,
  /** Varint bytes: values up to 2^21 - 1. */
  varintBytes: 3,
});

const messages = {
  damaged:
    "This collection link is damaged or contains invalid collection data.",
  newer:
    "This collection link was made by a newer version of EdenForge. Reload the page and try again.",
  browser:
    "This browser cannot open compressed collection links. Try a current version of Chrome, Edge, Firefox or Safari.",
  input: "This collection link is invalid or too large.",
  tooLarge:
    "This collection is too large for a link. Export it as JSON instead.",
} as const;

export class ShareLinkError extends Error {
  readonly kind: keyof typeof messages;
  constructor(kind: keyof typeof messages) {
    super(messages[kind]);
    this.kind = kind;
  }
}

const fail = (kind: keyof typeof messages): never => {
  throw new ShareLinkError(kind);
};

// Two-bit form state and the packed per-form fields.
const state = { absent: 0, unowned: 1, owned: 2 } as const;
const stellarBits = (value: boolean | undefined) =>
  value === undefined ? 0 : value ? 2 : 1;
const rarityBits = (value: number | undefined) => value ?? 0;

class BitWriter {
  private bytes: number[] = [];
  private bit = 0;
  write(value: number, width: number) {
    for (let i = width - 1; i >= 0; i--) {
      if (this.bit === 0) this.bytes.push(0);
      if ((value >> i) & 1)
        this.bytes[this.bytes.length - 1] |= 0x80 >> this.bit;
      this.bit = (this.bit + 1) % 8;
    }
  }
  /** Padding to the byte boundary is implicit: unwritten bits are zero. */
  done() {
    return this.bytes;
  }
}

class Reader {
  private offset = 0;
  private bit = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  get remainingBits() {
    return (this.bytes.length - this.offset) * 8 - this.bit;
  }
  bits(width: number) {
    if (width > this.remainingBits) fail("damaged");
    let value = 0;
    for (let i = 0; i < width; i++) {
      value = (value << 1) | ((this.bytes[this.offset] >> (7 - this.bit)) & 1);
      this.bit++;
      if (this.bit === 8) {
        this.bit = 0;
        this.offset++;
      }
    }
    return value;
  }
  /** Ends the bit section: the padding bits must be zero. */
  align() {
    if (this.bit !== 0 && this.bits(8 - this.bit) !== 0) fail("damaged");
  }
  byte() {
    if (this.bit !== 0 || this.offset >= this.bytes.length) fail("damaged");
    return this.bytes[this.offset++];
  }
  /** Unsigned LEB128, canonical (no redundant zero group), at most three bytes. */
  varint() {
    let value = 0;
    for (let i = 0; i < v2Limits.varintBytes; i++) {
      const byte = this.byte();
      value |= (byte & 0x7f) << (7 * i);
      if (!(byte & 0x80)) {
        if (i > 0 && byte === 0) fail("damaged");
        return value;
      }
    }
    return fail("damaged");
  }
  id() {
    const length = this.byte();
    if (length < 1 || length > v2Limits.idLength) fail("damaged");
    if (length > this.bytes.length - this.offset) fail("damaged");
    let id = "";
    for (let i = 0; i < length; i++) id += String.fromCharCode(this.byte());
    if (!stableId.safeParse(id).success) fail("damaged");
    return id;
  }
  end() {
    if (this.bit !== 0 || this.offset !== this.bytes.length) fail("damaged");
  }
}

function varint(value: number) {
  const out: number[] = [];
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value) byte |= 0x80;
    out.push(byte);
  } while (value);
  return out;
}

const idBytes = (id: string) => [
  id.length,
  ...Array.from(id, (c) => c.charCodeAt(0)),
];
/** Escaped IDs are ordered by their bytes (IDs are ASCII), so the order is canonical and duplicates are adjacent. */
const byBytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function toBase64Url(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string) {
  if (!text || !/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1)
    fail("input");
  const bytes = Uint8Array.from(
    atob(text.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  // Canonical base64url only: unused trailing bits must be zero.
  if (toBase64Url(bytes) !== text) fail("damaged");
  return bytes;
}

/** The uncompressed body for a collection, exactly as given. Choosing what to disclose is the caller's job. */
export function encodeBodyV2(
  input: Collection,
  dictionaryVersion = currentDictionary,
): Uint8Array<ArrayBuffer> {
  const collection = collectionSchema.parse({
    version: 1,
    collection: input,
  }).collection;
  const dictionary = shareDictionaries[dictionaryVersion];
  if (!dictionary) throw new Error("Unknown dictionary version.");
  const formIndex = new Map(dictionary.forms.map((id, i) => [id, i]));
  const identityIndex = new Map(dictionary.identities.map((id, i) => [id, i]));

  const slots: (FormProgress | undefined)[] = [];
  const escapedForms: [string, FormProgress][] = [];
  for (const [id, progress] of Object.entries(collection.forms)) {
    const index = formIndex.get(id);
    if (index === undefined) escapedForms.push([id, progress]);
    else slots[index] = progress;
  }
  const points: (number | undefined)[] = [];
  const escapedPoints: [string, number][] = [];
  for (const [id, value] of Object.entries(collection.points)) {
    const index = identityIndex.get(id);
    if (index === undefined) escapedPoints.push([id, value]);
    else points[index] = value;
  }
  if (
    escapedForms.length > v2Limits.escapes ||
    escapedPoints.length > v2Limits.escapes
  )
    fail("tooLarge");
  escapedForms.sort(([a], [b]) => byBytes(a, b));
  escapedPoints.sort(([a], [b]) => byBytes(a, b));

  // Arrays end at their last used slot, so the counts are minimal (canonical).
  const bits = new BitWriter();
  for (let i = 0; i < slots.length; i++)
    bits.write(
      slots[i] === undefined
        ? state.absent
        : slots[i]!.owned
          ? state.owned
          : state.unowned,
      2,
    );
  for (const progress of slots)
    if (progress) {
      bits.write(rarityBits(progress.rarity), 3);
      bits.write(stellarBits(progress.stellar), 2);
    }
  for (let i = 0; i < points.length; i++)
    bits.write(points[i] === undefined ? 0 : 1, 1);
  for (const value of points) if (value !== undefined) bits.write(value, 8);

  const body = [
    ...varint(slots.length),
    ...varint(points.length),
    ...bits.done(),
    ...varint(escapedForms.length),
  ];
  for (const [id, progress] of escapedForms)
    body.push(
      ...idBytes(id),
      ((progress.owned ? state.owned : state.unowned) << 6) |
        (rarityBits(progress.rarity) << 3) |
        (stellarBits(progress.stellar) << 1),
    );
  body.push(...varint(escapedPoints.length));
  for (const [id, value] of escapedPoints) body.push(...idBytes(id), value);
  return new Uint8Array(body);
}

/** Decodes a body against a dictionary. Every bound is checked before the work or allocation it limits. */
export function decodeBodyV2(
  body: Uint8Array,
  dictionaryVersion: number,
): Collection {
  const dictionary = shareDictionaries[dictionaryVersion];
  if (!dictionary) return fail("newer");
  if (body.length > v2Limits.body) fail("damaged");
  const read = new Reader(body);
  const formSlots = read.varint();
  const identitySlots = read.varint();
  if (formSlots > v2Limits.slots || identitySlots > v2Limits.slots)
    fail("damaged");
  // A link that uses slots this build does not know is from a newer dictionary revision: reject, never guess.
  if (
    formSlots > dictionary.forms.length ||
    identitySlots > dictionary.identities.length
  )
    fail("newer");
  if (formSlots * 2 + identitySlots > read.remainingBits) fail("damaged");

  const states = new Uint8Array(formSlots);
  let present = 0;
  for (let i = 0; i < formSlots; i++) {
    states[i] = read.bits(2);
    if (states[i] > state.owned) fail("damaged");
    if (states[i] !== state.absent) present++;
  }
  if (formSlots > 0 && states[formSlots - 1] === state.absent) fail("damaged");
  if (present * 5 > read.remainingBits) fail("damaged");

  const forms: Collection["forms"] = {};
  const progressOf = (owned: boolean, rarity: number, stellar: number) => {
    if (rarity === 1 || rarity > 5 || stellar > 2) fail("damaged");
    const progress: FormProgress = { owned };
    if (stellar) progress.stellar = stellar === 2;
    if (rarity) progress.rarity = rarity as FormProgress["rarity"];
    return progress;
  };
  for (let i = 0; i < formSlots; i++)
    if (states[i] !== state.absent)
      forms[dictionary.forms[i]] = progressOf(
        states[i] === state.owned,
        read.bits(3),
        read.bits(2),
      );

  const points: Collection["points"] = {};
  const withPoints: number[] = [];
  for (let i = 0; i < identitySlots; i++) if (read.bits(1)) withPoints.push(i);
  if (identitySlots > 0 && withPoints.at(-1) !== identitySlots - 1)
    fail("damaged");
  if (withPoints.length * 8 > read.remainingBits) fail("damaged");
  for (const i of withPoints) points[dictionary.identities[i]] = read.bits(8);
  read.align();

  // Escapes. An escaped ID may not repeat, and may not be one the encoder could have written as a slot: an ID
  // the link's own slot range covers. An ID appended to the dictionary after the link was made stays valid.
  const knownForms = new Set(dictionary.forms.slice(0, formSlots));
  const escapedForms = read.varint();
  if (escapedForms > v2Limits.escapes) fail("damaged");
  let previous = "";
  for (let i = 0; i < escapedForms; i++) {
    const id = read.id();
    if (
      byBytes(id, previous) <= 0 ||
      knownForms.has(id) ||
      Object.hasOwn(forms, id)
    )
      fail("damaged");
    previous = id;
    const packed = read.byte();
    const owned = packed >> 6;
    if (owned !== state.unowned && owned !== state.owned) fail("damaged");
    if (packed & 1) fail("damaged");
    forms[id] = progressOf(
      owned === state.owned,
      (packed >> 3) & 7,
      (packed >> 1) & 3,
    );
  }
  const knownIdentities = new Set(
    dictionary.identities.slice(0, identitySlots),
  );
  const escapedPoints = read.varint();
  if (escapedPoints > v2Limits.escapes) fail("damaged");
  previous = "";
  for (let i = 0; i < escapedPoints; i++) {
    const id = read.id();
    if (
      byBytes(id, previous) <= 0 ||
      knownIdentities.has(id) ||
      Object.hasOwn(points, id)
    )
      fail("damaged");
    previous = id;
    points[id] = read.byte();
  }
  read.end();

  const parsed = collectionSchema.safeParse({
    version: 1,
    collection: { forms, points },
  });
  return parsed.success ? parsed.data.collection : fail("damaged");
}

/** Whether this environment can inflate and deflate v2 bodies ("deflate", the zlib format). */
export function compressionSupported() {
  try {
    new DecompressionStream("deflate");
    new CompressionStream("deflate");
    return true;
  } catch {
    return false;
  }
}

/**
 * Encodes a v2 link. Not used by the share action in Release A. `compress` chooses the zlib-compressed body when
 * it is available and shorter; otherwise the body is stored uncompressed, which every build can read.
 */
export async function encodeShareV2(
  collection: Collection,
  pageUrl: string,
  {
    compress = true,
    dictionaryVersion = currentDictionary,
    meta,
  }: { compress?: boolean; dictionaryVersion?: number; meta?: ShareMeta } = {},
) {
  const body = encodeBodyV2(collection, dictionaryVersion);
  let payload: Uint8Array = body;
  let flags = 0;
  if (compress && compressionSupported()) {
    const deflated = await readBounded(
      streamFrom(body).pipeThrough(new CompressionStream("deflate")),
      v2Limits.body + 1024,
    );
    if (deflated.length < body.length) {
      payload = deflated;
      flags = 1;
    }
  }
  if (payload.length + 3 > v2Limits.frame) fail("tooLarge");
  const frame = new Uint8Array(payload.length + 3);
  frame.set([2, dictionaryVersion, flags]);
  frame.set(payload, 3);
  const url = new URL(pageUrl);
  // The labels of the link that brought the sharer here say nothing about whoever opens this one.
  url.search = "";
  url.hash = "";
  const suffix = meta ? encodeMeta(meta) : "";
  const link =
    url.href +
    shareV2Prefix +
    toBase64Url(frame) +
    (suffix ? "." + suffix : "");
  if (link.length - url.href.length > v2Limits.fragment) fail("tooLarge");
  return link;
}

export async function decodeShareV2(fragment: string): Promise<Collection> {
  if (
    !fragment.startsWith(shareV2Prefix) ||
    fragment.length > v2Limits.fragment
  )
    fail("input");
  const frame = fromBase64Url(
    fragment.slice(shareV2Prefix.length).split(".")[0],
  );
  if (frame.length < 3 || frame.length > v2Limits.frame) fail("damaged");
  const [format, dictionaryVersion, flags] = frame;
  if (format !== 2) fail("damaged");
  if (!shareDictionaries[dictionaryVersion]) fail("newer");
  if (flags & ~1) fail("damaged");
  let body = frame.subarray(3);
  if (flags & 1) {
    if (!compressionSupported()) fail("browser");
    try {
      body = await readBounded(
        streamFrom(new Uint8Array(body)).pipeThrough(
          new DecompressionStream("deflate"),
        ),
        v2Limits.body,
      );
    } catch {
      fail("damaged");
    }
  }
  return decodeBodyV2(body, dictionaryVersion);
}
