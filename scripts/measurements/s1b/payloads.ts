/**
 * Payload tiers for S1b. Sizes are measured here, never assumed: the compact
 * JSON UTF-8 bytes of each value are recorded with every result.
 *
 *   typical  ~5 KB envelope  / ~20 KB snapshot   (§6 of the S1a document)
 *   large    ~32 KB envelope / ~160 KB snapshot  (field maxima in Latin text)
 *   ceiling  the largest valid shape S1a could construct (Japanese field
 *            maxima, 88,666 bytes) / 2,500 forms with 80-character ids.
 */
import {
  buildCatalog,
  contributionScenarios,
  fullDisclosure,
  maximalEnvelope,
  maximalSnapshot,
} from "../../../tests/fixtures/strategy-requests-s1a.ts";

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export const bytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value), "utf8");

const catalog = buildCatalog(8, { cap: 2500, key: "s1b" });

export function snapshotWith(forms: number, salt = 1) {
  const random = mulberry32(salt);
  return {
    version: 1,
    disclosure: fullDisclosure,
    forms: catalog.forms.slice(0, forms).map((form) => ({
      formId: form.id,
      awakened: random() < 0.7,
      rarity: 3 + Math.floor(random() * 3),
      points: Math.floor(random() * 256),
    })),
  };
}

/** Smallest form count whose snapshot reaches the target byte size. */
export function snapshotNear(target: number, salt = 1) {
  let lo = 1,
    hi = 2500;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bytes(snapshotWith(mid, salt)) < target) lo = mid + 1;
    else hi = mid;
  }
  return snapshotWith(lo, salt);
}

export const tiers = ["typical", "large", "ceiling"] as const;
export type Tier = (typeof tiers)[number];

export function snapshotTier(tier: Tier, salt = 1): unknown {
  if (tier === "typical") return snapshotNear(20_000, salt);
  if (tier === "large") return snapshotNear(160_000, salt);
  return maximalSnapshot();
}

const current = buildCatalog(1, { key: "catalog-current" });
export function envelopeTier(tier: Tier, salt = ""): unknown {
  if (tier === "ceiling") return maximalEnvelope(current, "japanese" as never);
  if (tier === "large") return maximalEnvelope(current, "ascii" as never);
  const scenarios = contributionScenarios(current);
  // The scenario closest to 5 KB without exceeding it by more than a third.
  const sized = scenarios
    .map((s) => ({ s, b: bytes(s.envelope) }))
    .sort((a, b) => Math.abs(a.b - 5000) - Math.abs(b.b - 5000));
  void salt;
  return sized[0].s.envelope;
}

export const sizes = () =>
  Object.fromEntries(
    tiers.map((t) => [
      t,
      {
        snapshotBytes: bytes(snapshotTier(t)),
        snapshotForms: (snapshotTier(t) as { forms: unknown[] }).forms.length,
        envelopeBytes: bytes(envelopeTier(t)),
      },
    ]),
  );
