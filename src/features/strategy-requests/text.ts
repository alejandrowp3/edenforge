/** JSON text must be valid Unicode and cannot contain database-incompatible NUL. */
export function hasInvalidText(value: unknown): boolean {
  if (typeof value === "string") {
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c === 0) return true;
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
