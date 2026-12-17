import {
  badgeCategories,
  badgeSchema,
  type Badge,
} from "../src/features/catalog/equipment.ts";
import { badgeEffects } from "./badge-effects.ts";
import {
  fingerprint,
  plain,
  slug,
  type ImportOptions,
  type ImportResult,
} from "./equipment-import-lib.ts";

// Turns a MediaWiki export (Special:Export) of the wiki's Badgelist page into candidate badge records. Offline, like the
// other importers: it reads a file the owner downloaded.
//
// The badge list is not a Cargo table. It is a column of `{{Badge|filter=…|name=…|effect=…|location=…}}` calls in the
// page text, so this reads that text. Kept: the name, the wiki's filter (as `category`), and the effect. The effect is
// either a plain stat line ("PWR +30, SPD +30"), which is data, or a sentence we wrote (scripts/badge-effects.ts). The
// wiki's wording of anything else is not copied. Left out on purpose: Location (prose, and it changes as events end).
// Rows whose value the wiki shows as "?" keep no effect. Everything is `reported`; nothing is `verified`.

type Category = (typeof badgeCategories)[number];
const categoryOf: Record<string, Category> = {
  stat: "stat",
  stats: "stat",
  skill: "skill",
  ore: "ore",
  "exp/git": "exp-git",
  resist: "resist",
  elementresist: "element-resist",
  mixed: "other",
  mix: "other",
};

/** The text of the first page in a MediaWiki export, with the XML escapes undone. */
export function exportedPageText(xml: string): string {
  const match = /<text\b[^>]*>([\s\S]*?)<\/text>/.exec(xml);
  if (!match)
    throw new Error("No <text> in the file. Is it a Special:Export file?");
  return match[1]!
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Every `{{Badge|…}}` call, found by matching braces, so a nested `{{status icon|…}}` does not end it early. */
export function badgeCalls(text: string): string[] {
  const calls: string[] = [];
  const open = /\{\{\s*Badge\s*\|/gi;
  let match: RegExpExecArray | null;
  while ((match = open.exec(text))) {
    let depth = 0;
    let end = -1;
    for (let i = match.index; i < text.length; i++) {
      if (text.startsWith("{{", i)) {
        depth++;
        i++;
      } else if (text.startsWith("}}", i)) {
        depth--;
        i++;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end < 0) break;
    calls.push(text.slice(match.index + 2, end - 2));
    open.lastIndex = end;
  }
  return calls;
}

/** The named parameters of one call. A pipe inside `[[…|…]]` or `{{…}}` does not split. */
export function parameters(call: string): Record<string, string> {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < call.length; i++) {
    const two = call.slice(i, i + 2);
    if (two === "[[" || two === "{{") {
      depth++;
      current += two;
      i++;
    } else if (two === "]]" || two === "}}") {
      depth--;
      current += two;
      i++;
    } else if (call[i] === "|" && depth === 0) {
      parts.push(current);
      current = "";
    } else current += call[i];
  }
  parts.push(current);
  const named: Record<string, string> = {};
  for (const part of parts.slice(1)) {
    const at = part.indexOf("=");
    if (at > 0)
      named[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1);
  }
  return named;
}

/** Wiki markup out of an effect, leaving the words. Icons are dropped; "(x) text" and links keep their text. */
export function cleanEffect(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/'{2,}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const stat = String.raw`[A-Za-z][A-Za-z/ .]*?`;
const clause = new RegExp(
  String.raw`^${stat} ?[+-] ?\d[\d,]*%?(?: except HP/MP)?$|^Stats [+-]\d+ except HP/MP\.?$`,
);
/** A line of nothing but stat changes, such as "PWR +30, SPD +30". That is data, so it is kept as it is. */
export const isStatLine = (effect: string) =>
  effect
    .split(/\s*(?:,|;|\band\b)\s*/)
    .every((part) => clause.test(part.trim()));

const obtains = /^Obtain (.+)$/;

export function importBadges(
  xml: string,
  { observedOn, baseUrl = "https://anothereden.wiki" }: ImportOptions,
): ImportResult<Badge> & { total: number } {
  const calls = badgeCalls(exportedPageText(xml));
  const result: ImportResult<Badge> & { total: number } = {
    records: [],
    skipped: [],
    flags: [],
    unmapped: [],
    total: calls.length,
  };
  const known = new Set(["filter", "name", "effect", "location"]);
  const unmapped = new Set<string>();
  const byId = new Map<string, { at: number; record: Badge; count: number }>();
  const url = `${baseUrl}/w/Badgelist`;

  calls.forEach((call, index) => {
    const at = index + 1;
    const params = parameters(call);
    for (const key of Object.keys(params))
      if (!known.has(key)) unmapped.add(key);
    const name = plain(params.name).text;
    if (!name) return result.skipped.push({ row: at, reason: "No name." });
    const effect = cleanEffect(params.effect ?? "");
    const filter = (params.filter ?? "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "");
    const category = categoryOf[filter];
    if (!category && filter)
      result.flags.push(
        `Row ${at}: ${name} has the unknown filter "${filter.slice(0, 30)}".`,
      );

    const unknownValue = effect.includes("?");
    const idSource =
      `${name} ${unknownValue ? effect.replace(/\?/g, "unknown") : effect}`
        .replace(/\+/g, " plus ")
        .replace(/(?<=\w)-(?=\s|$)/g, " minus ");
    const id = slug(idSource) || `b-${fingerprint(`${name}|${effect}`)}`;

    let text: string | undefined;
    if (unknownValue || !effect) text = undefined;
    else if (badgeEffects[id]) text = badgeEffects[id];
    else if (isStatLine(effect)) text = effect;
    else {
      const taught = obtains.exec(effect);
      if (taught && category === "skill")
        text = `Teaches the skill ${taught[1]}.`;
      else
        result.flags.push(
          `Row ${at}: ${name} (${id}) has no effect written yet.`,
        );
    }

    const parsed = badgeSchema.safeParse({
      id,
      name: unknownValue ? `${name} (value unknown)` : name,
      verification: "reported",
      evidence: [{ kind: "community", url, observedOn }],
      ...(category ? { category } : {}),
      ...(text ? { effect: text } : {}),
    });
    if (!parsed.success)
      return result.skipped.push({
        row: at,
        reason: parsed.error.issues[0]?.message ?? "Does not fit the schema.",
      });
    const before = byId.get(id);
    if (before) {
      before.count++;
      // The same badge listed twice can differ in capitalization or spacing only; compare the words.
      const words = (record: Badge) =>
        JSON.stringify([
          record.name,
          record.category,
          slug(record.effect ?? ""),
        ]);
      if (words(before.record) !== words(parsed.data))
        result.skipped.push({
          row: at,
          reason: `"${name}" shares an ID with row ${before.at} but differs.`,
        });
      return;
    }
    byId.set(id, { at, record: parsed.data, count: 1 });
  });

  const merged = [...byId.values()].reduce((n, e) => n + e.count - 1, 0);
  if (merged)
    result.flags.push(
      `${merged} rows repeated an earlier badge with the same name and effect and were merged (they differ only in where they are found).`,
    );
  result.records = [...byId.values()].map((entry) => entry.record);
  result.unmapped = [...unmapped].sort();
  return result;
}
