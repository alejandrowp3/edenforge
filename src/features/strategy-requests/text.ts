const tab = 9;
const lineFeed = 10;
const carriageReturn = 13;
const del = 127;

/**
 * JSON text must be valid Unicode, must not contain database-incompatible NUL, and
 * must not carry control characters a player cannot type on purpose.
 *
 * Only tab and line feed are kept, plus a carriage return that begins a CRLF pair,
 * so text pasted from a Windows editor survives unchanged. Every other C0 control
 * and DEL is rejected. This is a correctness rule and a size rule: a control
 * character serializes as the six-byte escape `\u0001`, six UTF-8 bytes for one
 * UTF-16 code unit, so a payload inside every field limit could otherwise exceed
 * the aggregate ceiling by stuffing them (S1a measured 173,866 bytes that way).
 *
 * The text is checked character by character, independently of the payload's total
 * size, so a short string of invalid text is rejected on its own.
 */
export function hasInvalidText(value: unknown): boolean {
  if (typeof value === "string") {
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c === del) return true;
      if (
        c < 32 &&
        c !== tab &&
        c !== lineFeed &&
        !(c === carriageReturn && value.charCodeAt(i + 1) === lineFeed)
      )
        return true;
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = value.charCodeAt(++i);
        if (Number.isNaN(next) || next < 0xdc00 || next > 0xdfff) return true;
      } else if (c >= 0xdc00 && c <= 0xdfff) return true;
    }
    return false;
  }
  if (Array.isArray(value)) return value.some(hasInvalidText);
  return (
    value !== null &&
    typeof value === "object" &&
    Object.values(value).some(hasInvalidText)
  );
}
