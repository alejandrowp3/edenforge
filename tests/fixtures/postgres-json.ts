/**
 * A model of how PostgreSQL renders `jsonb` back to text, so a test can predict
 * `octet_length(column::text)` without a database.
 *
 * `jsonb_out` is not `JSON.stringify`: it writes a space after the colon in an
 * object and after the comma between members, sorts object keys by byte length
 * and then bytewise, and keeps strings decoded, escaping only what JSON
 * requires. That difference is the whole reason the application ceiling and the
 * column check are different numbers.
 *
 * The model is checked against a real server in the P2 rehearsal, which runs
 * from its pinned baseline checkout; see docs/strategy-requests-p2-rehearsal.md
 * and `pnpm test:historical-p2`.
 */
function escapePostgres(value: string): string {
  let out = '"';
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (character === '"') out += '\\"';
    else if (character === "\\") out += "\\\\";
    else if (code === 8) out += "\\b";
    else if (code === 12) out += "\\f";
    else if (code === 10) out += "\\n";
    else if (code === 13) out += "\\r";
    else if (code === 9) out += "\\t";
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += character;
  }
  return `${out}"`;
}

function compareKeys(a: string, b: string): number {
  const aBytes = Buffer.from(a, "utf8");
  const bBytes = Buffer.from(b, "utf8");
  return aBytes.length !== bBytes.length
    ? aBytes.length - bBytes.length
    : Buffer.compare(aBytes, bBytes);
}

export function jsonbText(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return escapePostgres(value);
  if (Array.isArray(value))
    return `[${value.map((item) => jsonbText(item)).join(", ")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => compareKeys(a, b));
    return `{${entries
      .map(([key, item]) => `${escapePostgres(key)}: ${jsonbText(item)}`)
      .join(", ")}}`;
  }
  return "null";
}

/** What `octet_length(value::jsonb::text)` reports. */
export const jsonbTextBytes = (value: unknown) =>
  Buffer.byteLength(jsonbText(value), "utf8");

/** What the application and the recovery validators measure. */
export const compactBytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value), "utf8");
