import {
  grastaSchema,
  type Grasta,
} from "../src/features/catalog/equipment.ts";

// Turns an export of the wiki's Cargo `Grasta` table into candidate records. Pure: it reads rows it is given and
// never touches the network. The owner downloads the export in their own browser.
//
// What it keeps: names, numbers and flags (facts). What it leaves out on purpose: the prose columns (Effect, Upgrade,
// Obtain), the image, and the Personality column, whose meaning is not yet established. Everything it
// produces is `reported` with a community source; nothing becomes `verified` without the owner checking the game.

export type CargoRow = Record<string, unknown>;
export type ImportOptions = {
  observedOn: string;
  baseUrl?: string;
  /** Finds the character form a Valor Chant (VC) Grasta belongs to. Without it the Connection column is left out. */
  resolveForm?: (connection: string) => { formId?: string; reason?: string };
};
export type ImportResult<T = Grasta> = {
  records: T[];
  skipped: { row: number; reason: string }[];
  flags: string[];
  unmapped: string[];
};

const defaultBase = "https://anothereden.wiki";
const mappedColumns = new Set([
  "_pageName",
  "Connection",
  "Page",
  "Name",
  "Stat1",
  "Value1",
  "Stat2",
  "Value2",
  "Type",
  "Tier",
  "Awakened",
  "Shareable",
  "Unreleased",
]);

/**
 * Reads an export file. Browsers' "raw data" views sometimes save JSON with the quotes around keys removed, and a
 * long text value can run over several lines. When strict parsing fails, one pass outside the text values quotes bare
 * keys, and inside them turns a raw line break into \\n. Anything that still does not parse is an error.
 */
export function parseExport(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (first) {
    try {
      return JSON.parse(repairExport(text));
    } catch {
      throw first;
    }
  }
}

function repairExport(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      else if (char === "\n") {
        out += "\\n";
        continue;
      } else if (char === "\r") continue;
      else if (char === "\t") {
        out += "\\t";
        continue;
      }
      out += char;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    // A bare key: a word followed by a colon, right after a line start, "{" or ",".
    if (/[A-Za-z_]/.test(char) && /(^|[\n{,])\s*$/.test(out.slice(-40))) {
      const key = /^[A-Za-z_][A-Za-z0-9_]*(?=\s*:)/.exec(text.slice(i));
      if (key) {
        out += '"' + key[0] + '"';
        i += key[0].length - 1;
        continue;
      }
    }
    out += char;
  }
  return out;
}

/** Accepts a Cargo export (a list of rows) or the API's `cargoquery` wrapper. */
export function rowsOf(input: unknown): CargoRow[] {
  const list = Array.isArray(input)
    ? input
    : input &&
        typeof input === "object" &&
        Array.isArray((input as { cargoquery?: unknown }).cargoquery)
      ? (input as { cargoquery: { title?: CargoRow }[] }).cargoquery.map(
          (entry) => entry.title ?? {},
        )
      : null;
  if (!list) throw new Error("Expected a list of rows or a cargoquery result.");
  list.forEach((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw new Error(
        `Row ${index + 1} is not an object. Fix the export so row numbers stay true.`,
      );
  });
  return list as CargoRow[];
}

const entities: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#039;": "'",
  "&nbsp;": " ",
};

/** Wikitext to plain text. Returns the text and whether markup was left over. */
export function plain(value: unknown): { text: string; leftover: boolean } {
  const text = String(value ?? "")
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, "")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/'{2,}/g, "")
    .replace(/&(?:amp|lt|gt|quot|#0?39|nbsp);/g, (m) => entities[m] ?? m)
    .replace(/\s+/g, " ")
    .trim();
  return { text, leftover: /[[\]{}<>|]|&\w+;|&#\d+;/.test(text) };
}

export const slug = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");

/** Short stable fingerprint, for names with no Latin letters or digits to build an ID from. */
export function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (const char of value) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, "0");
}

export function flag(
  value: unknown,
  column: string,
  at: number,
  flags: string[],
): boolean | undefined {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  if (["yes", "1", "true"].includes(text)) return true;
  if (["no", "0", "false"].includes(text)) return false;
  if (text !== "")
    flags.push(
      `Row ${at}: ${column} has the unrecognised value "${text.slice(0, 30)}" and was left out.`,
    );
  return undefined;
}

export function whole(value: unknown): number | undefined {
  const text = String(value ?? "").trim();
  return /^-?\d+$/.test(text) ? Number(text) : undefined;
}

/** A stat number: whole or decimal, optionally signed, optionally a percentage. */
function amount(
  value: unknown,
): { value: number; unit?: "percent" } | undefined {
  const match = /^([+-]?\d+(?:\.\d+)?)\s*(%?)$/.exec(
    String(value ?? "").trim(),
  );
  if (!match) return undefined;
  return {
    value: Number(match[1]),
    ...(match[2] ? { unit: "percent" as const } : {}),
  };
}

export function importGrastas(
  rows: CargoRow[],
  { observedOn, baseUrl = defaultBase, resolveForm }: ImportOptions,
): ImportResult {
  const result: ImportResult = {
    records: [],
    skipped: [],
    flags: [],
    unmapped: [
      ...new Set(
        rows.flatMap((row) =>
          Object.keys(row).filter((key) => !mappedColumns.has(key)),
        ),
      ),
    ].sort(),
  };
  const built: { row: number; record: Grasta }[] = [];

  rows.forEach((row, index) => {
    const at = index + 1;
    const name = plain(row.Name);
    if (!name.text) return result.skipped.push({ row: at, reason: "No name." });
    if (name.leftover)
      return result.skipped.push({
        row: at,
        reason: `The name still has markup after cleaning: "${name.text.slice(0, 60)}".`,
      });
    const type = plain(row.Type).text;
    const tier = whole(row.Tier);
    const validTier =
      tier !== undefined && tier >= 1 && tier <= 9 ? tier : undefined;
    if (String(row.Tier ?? "").trim() && validTier === undefined)
      result.flags.push(
        `Row ${at}: Tier "${String(row.Tier).slice(0, 12)}" is not a whole number from 1 to 9 and was left out.`,
      );
    // The ID comes from the name only, so a wiki correction to type or tier does not break saved builds.
    const id = slug(name.text) || `g-${fingerprint(name.text)}`;

    const stats = [1, 2].flatMap((n) => {
      const stat = plain(row[`Stat${n}`]).text;
      const value = amount(row[`Value${n}`]);
      if (!stat && String(row[`Value${n}`] ?? "").trim() === "") return [];
      if (!stat || value === undefined) {
        result.flags.push(
          `Row ${at}: Stat${n}/Value${n} is incomplete and was left out.`,
        );
        return [];
      }
      return [{ stat: stat.slice(0, 40), ...value }];
    });
    const page = plain(row._pageName ?? row.Page).text;
    const url = page
      ? `${baseUrl}/w/${encodeURIComponent(page.replace(/ /g, "_"))}`
      : `${baseUrl}/w/Special:CargoTables/Grasta`;
    const unreleased = flag(row.Unreleased, "Unreleased", at, result.flags);
    const shared = flag(row.Shareable, "Shareable", at, result.flags);
    const awakened = flag(row.Awakened, "Awakened", at, result.flags);
    // Only a Valor Chant Grasta belongs to one character. The other types use Connection for a skill or stance.
    const connection = plain(row.Connection).text;
    const owner =
      resolveForm && connection && type.toLowerCase() === "vc"
        ? resolveForm(connection)
        : undefined;
    if (owner?.reason)
      result.flags.push(
        `Row ${at}: ${name.text} is tied to ${owner.reason}, so it has no character link.`,
      );
    const candidate = {
      id,
      name: name.text,
      verification: "reported",
      evidence: [{ kind: "community", url, observedOn }],
      ...(type ? { category: slug(type) } : {}),
      ...(validTier === undefined ? {} : { tier: validTier }),
      ...(stats.length ? { stats } : {}),
      ...(shared === undefined ? {} : { shared }),
      ...(awakened === undefined ? {} : { awakened }),
      ...(unreleased === undefined ? {} : { released: !unreleased }),
      ...(owner?.formId ? { restrictions: { forms: [owner.formId] } } : {}),
    };
    const parsed = grastaSchema.safeParse(candidate);
    if (!parsed.success)
      return result.skipped.push({
        row: at,
        reason: parsed.error.issues[0]?.message ?? "Does not fit the schema.",
      });
    built.push({ row: at, record: parsed.data });
  });

  // Different Grastas share a name (same name, different stats). Identical rows are the same item listed again.
  // Variants get an ID from the name plus what tells them apart: the stats, tier and awakened state.
  const byName = new Map<string, typeof built>();
  for (const entry of built)
    byName.set(entry.record.id, [
      ...(byName.get(entry.record.id) ?? []),
      entry,
    ]);
  let merged = 0;
  for (const [base, entries] of byName) {
    const variants = new Map<string, typeof built>();
    for (const entry of entries) {
      const key = JSON.stringify([
        entry.record.stats,
        entry.record.tier,
        entry.record.awakened,
        entry.record.category,
      ]);
      variants.set(key, [...(variants.get(key) ?? []), entry]);
    }
    for (const group of variants.values()) {
      const contents = new Set(
        group.map((entry) => JSON.stringify({ ...entry.record, id: "" })),
      );
      if (contents.size > 1) {
        const rowsList = group.map((entry) => entry.row);
        result.skipped.push({
          row: rowsList[0],
          reason: `"${group[0].record.name}": ${group.length} rows (${rowsList.slice(0, 8).join(", ")}${rowsList.length > 8 ? ", …" : ""}) have the same stats, tier and type but different flags; all were left out for you to resolve.`,
        });
        continue;
      }
      merged += group.length - 1;
      const first = group[0].record;
      const suffix =
        variants.size === 1
          ? ""
          : slug(
              [
                ...(first.stats ?? []).map(
                  (entry) =>
                    `${entry.stat} ${entry.value}${entry.unit === "percent" ? "p" : ""}`,
                ),
                first.tier === undefined ? "" : `t${first.tier}`,
                first.awakened ? "awakened" : "",
              ].join(" "),
            );
      const id = suffix
        ? `${base.slice(0, 40).replace(/-+$/, "")}-${suffix}`
            .slice(0, 80)
            .replace(/-+$/, "")
        : base;
      result.records.push({ ...first, id });
    }
  }
  if (merged)
    result.flags.push(
      `${merged} rows repeated an earlier row exactly and were merged.`,
    );
  const ids = new Set<string>();
  result.records = result.records.filter((record) => {
    if (!ids.has(record.id)) return (ids.add(record.id), true);
    result.skipped.push({
      row: 0,
      reason: `ID ${record.id} came out twice after variants were told apart; left out.`,
    });
    return false;
  });
  return result;
}

export function reportText(
  result: ImportResult<unknown>,
  total: number,
  label = "Grasta",
): string {
  const lines = [
    `# ${label} import report`,
    "",
    `Rows read: ${total}. Candidate records: ${result.records.length}. Skipped: ${result.skipped.length}. Flags: ${result.flags.length}.`,
    "",
    "Every record is `reported` with a community source. None is `verified`.",
    "",
    "## Columns left out on purpose",
    "",
    result.unmapped.length
      ? result.unmapped.map((name) => `- ${name}`).join("\n")
      : "- none",
    "",
    "Prose columns (Effect, Upgrade, Obtain) are not copied. Personality is not mapped until its meaning is confirmed in the game. Connection is used only for Valor Chant Grastas, to find the character form; for other types it names a skill or stance and is ignored.",
    "",
    "## Skipped rows",
    "",
    result.skipped.length
      ? result.skipped
          .map((entry) => `- Row ${entry.row}: ${entry.reason}`)
          .join("\n")
      : "- none",
    "",
    "## Flags",
    "",
    result.flags.length
      ? result.flags.map((text) => `- ${text}`).join("\n")
      : "- none",
    "",
  ];
  return lines.join("\n");
}
