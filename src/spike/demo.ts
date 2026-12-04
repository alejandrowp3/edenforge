import type { Catalog, Form } from "../features/catalog/schema";
import { groupIdentities } from "../features/collection/identities";
import { storageKey, type Collection } from "../features/collection/model";

/**
 * An isolated demonstration collection built from the real catalog so each presentation case appears near the top.
 * It lives in memory only; the player's saved collection is never read or written in demo mode.
 */
export function demoCollection(catalog: Catalog): Collection {
  const identities = groupIdentities(catalog.forms);
  const forms: Collection["forms"] = {};
  const points: Collection["points"] = {};
  const pick = <T>(items: T[], index = 0) => items[index];
  const styles = (forms: Form[]) => new Set(forms.map((form) => form.style));

  const single = identities.filter((i) => !i.alter && i.forms.length === 1);
  const triple = identities.filter(
    (i) =>
      !i.alter &&
      ["NS", "AS", "ES"].every((s) => styles(i.forms).has(s as Form["style"])),
  );
  const alters = identities
    .filter((i) => i.alter && i.alias)
    .sort((a, b) => (b.alias?.length ?? 0) - (a.alias?.length ?? 0));
  const unknownSa = identities.filter(
    (i) =>
      !i.alter &&
      i.forms.length >= 2 &&
      i.forms.every((f) => f.stellar === undefined),
  );

  const own = (form: Form, patch: Record<string, unknown> = {}) => {
    forms[form.id] = { owned: true, ...patch } as Collection["forms"][string];
  };
  // Single-form owned with recorded rarity.
  const s0 = pick(single, 0);
  if (s0) own(s0.forms[0], { rarity: s0.forms[0].rarities?.at(-1) ?? 5 });
  // Single-form missing is simply left out (s1).
  // NS awakened + AS owned + ES missing, with recorded Light/Shadow progression.
  const t0 = pick(triple, 0);
  if (t0) {
    own(
      t0.forms.find((f) => f.style === "NS")!,
      { stellar: true, rarity: 5 },
    );
    own(
      t0.forms.find((f) => f.style === "AS")!,
      { rarity: 4 },
    );
    points[t0.id] = 18;
  }
  // Longest Alter alias, owned, eligibility not verified when possible.
  const a0 = pick(alters, 0);
  if (a0) own(a0.forms[0]);
  // Owned form whose awakening eligibility is unknown.
  const u0 = pick(unknownSa, 0);
  if (u0) own(u0.forms[0]);
  // A verified Stellar Awakened form.
  const v = identities.find(
    (i) => i.forms.some((f) => f.stellar === true) && !forms[i.forms[0].id],
  );
  if (v)
    own(
      v.forms.find((f) => f.stellar === true)!,
      { stellar: true },
    );
  // Deterministic filler so the list has realistic density.
  catalog.forms.forEach((form, index) => {
    if (!forms[form.id] && index % 5 < 2)
      own(form, form.stellar && index % 7 === 0 ? { stellar: true } : {});
  });
  return { forms, points };
}

export function demoStorage(catalog: Catalog): Storage {
  const data = new Map<string, string>([
    [
      storageKey,
      JSON.stringify({
        state: { collection: demoCollection(catalog) },
        version: 1,
      }),
    ],
  ]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    clear: () => data.clear(),
    key: (index) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}
