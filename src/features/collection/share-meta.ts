const metaPrefixes = { v1: "#collection=1.", v2: "#collection=2." } as const;

/** Who shared a link and when. Optional, outside the compressed snapshot, so older links stay valid as they are. */
export type ShareMeta = { name?: string; date?: string };
export const maxShareName = 30;
const metaDate = /^\d{4}-\d{2}-\d{2}$/;

export function cleanShareName(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxShareName);
}

export function localDateStamp(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export const urlSafe = (base64: string) =>
  base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

export function encodeMeta(meta: ShareMeta) {
  const name = meta.name ? cleanShareName(meta.name) : "";
  const body: { n?: string; d?: string } = {};
  if (name) body.n = name;
  if (meta.date && metaDate.test(meta.date)) body.d = meta.date;
  if (!body.n && !body.d) return "";
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  return urlSafe(
    btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")),
  );
}

/** Reads the optional name and date of a link. Never throws: a bad suffix only means there is nothing to show. */
export function parseShareMeta(fragment: string): ShareMeta | undefined {
  const prefix = [metaPrefixes.v1, metaPrefixes.v2].find((p) =>
    fragment.startsWith(p),
  );
  if (!prefix) return undefined;
  const suffix = fragment.slice(prefix.length).split(".")[1];
  if (!suffix || !/^[A-Za-z0-9_-]{1,400}$/.test(suffix)) return undefined;
  try {
    const bytes = Uint8Array.from(
      atob(suffix.replaceAll("-", "+").replaceAll("_", "/")),
      (letter) => letter.charCodeAt(0),
    );
    const body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    ) as { n?: unknown; d?: unknown };
    const meta: ShareMeta = {};
    if (typeof body.n === "string") {
      const name = cleanShareName(body.n);
      if (name) meta.name = name;
    }
    if (
      typeof body.d === "string" &&
      metaDate.test(body.d) &&
      !Number.isNaN(Date.parse(body.d + "T00:00:00Z"))
    )
      meta.date = body.d;
    return meta.name || meta.date ? meta : undefined;
  } catch {
    return undefined;
  }
}
