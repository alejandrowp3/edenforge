/**
 * Whether what is on screen may authorize a new moderation (P9a, F41-3).
 *
 * A moderation names a target (a proposal, or a contributor handle) and the
 * request revision and recovery generation it was confirmed against. The
 * target comes from one read — a proposals page or the contributor roster —
 * and that read carries the revision and generation it was taken at. The
 * screen also holds the request detail and the overview, each read at its own
 * moment. A command is only offered when all of them agree and none of them is
 * a cached copy whose refresh failed: otherwise a stale target could travel
 * with a newer revision, or one generation's handle with another's.
 *
 * They must also agree with the generation the account's reads have observed
 * (generation.ts, F41-6). That observation moves as soon as any read shows the
 * service was restored, so it can be ahead of every copy on screen; it retires
 * the earlier generation's work at once, but it authorizes nothing by itself.
 */
export type ReadContext = { generation: string; revision: number };

export type Authority =
  | { ready: true; generation: string; revision: number }
  | {
      ready: false;
      /**
       * loading: not read yet. checking: a read is in flight. failed: the last
       * refresh failed, so what is shown is an older copy. mismatch: the reads
       * disagree and must be read again together.
       */
      reason: "loading" | "checking" | "failed" | "mismatch";
    };

export function authorize(input: {
  /** The read that delivered the target, if the target is on screen. */
  source: ReadContext | undefined;
  /** Every read involved finished while this screen was open. */
  fresh: boolean;
  /** Some read involved has a cached copy whose last refresh failed. */
  failed: boolean;
  fetching: boolean;
  detailRevision: number | undefined;
  overviewGeneration: string | undefined;
  /**
   * The generation in force for the account: `undefined` before any read,
   * `null` while overlapping reads disagree about it.
   */
  observedGeneration: string | null | undefined;
  /** Other reads the screen combines with the source (the other list). */
  others?: readonly ReadContext[];
}): Authority {
  if (input.failed) return { ready: false, reason: "failed" };
  if (
    !input.source ||
    input.detailRevision === undefined ||
    input.overviewGeneration === undefined
  )
    return { ready: false, reason: "loading" };
  if (input.fetching || !input.fresh)
    return { ready: false, reason: "checking" };
  const { source } = input;
  const agree = (other: ReadContext) =>
    other.generation === source.generation &&
    other.revision === source.revision;
  if (
    source.generation !== input.observedGeneration ||
    source.generation !== input.overviewGeneration ||
    source.revision !== input.detailRevision ||
    !(input.others ?? []).every(agree)
  )
    return { ready: false, reason: "mismatch" };
  return {
    ready: true,
    generation: source.generation,
    revision: source.revision,
  };
}
