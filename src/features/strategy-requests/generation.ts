import type { QueryClient } from "@tanstack/react-query";
import { strategyGenerationKey, strategyPrivateKey } from "./keys.ts";

/**
 * Which recovery generation the service is in, as this account's own reads
 * have established it (P9a, F41-6).
 *
 * Two different things are known at different moments:
 *
 * - that the generation has changed — one read answered by the service is
 *   enough; and
 * - that everything on screen has been read again and agrees — which is what
 *   authorizes a new command (`review-context.ts`).
 *
 * Work that belongs to a generation (a seen marker in flight, a held save) is
 * retired by the first, never by the second: waiting for the overview or any
 * other cached copy to catch up would leave an earlier generation's late
 * answer free to act on the current session in between.
 *
 * Generations are opaque, so their order comes from the reads themselves. The
 * service only moves forward, so a read *sent after* a generation was already
 * known here, and answered with another one, names the later generation. A
 * read that was already on its way proves nothing by arriving late: if it
 * names a generation that was superseded it is ignored, and if it names one
 * never seen, nothing here can order the two, so no generation is in force
 * until a read sent afterwards settles it. Each generation heard of for the
 * first time moves that point forward: a read sent before it was heard of
 * cannot know about it, so it cannot settle anything either (F43-2). A cached
 * response is never an observation: only a read's own answer is.
 *
 * The entry lives in the account's private cache, so the account lifecycle
 * owns it: `clearStrategyAccount` drops it with everything else.
 */
export type GenerationAuthority = {
  /** The generation in force; `null` while overlapping reads disagree. */
  generation: string | null;
  /**
   * When this was established — while nothing is in force, when the latest
   * contender was first heard of. A read sent after it is later knowledge.
   */
  since: number;
  /** Generations a later read superseded. An earlier read cannot bring one back. */
  retired: ReadonlySet<string>;
  /** While nothing is in force: the generations the overlapping reads named. */
  contenders: ReadonlySet<string>;
};

/**
 * The kinds of private entry that hold one generation's work, keyed
 * `[…private, kind, generation]`. An observed change removes every other
 * generation's entry, so a late answer finds nothing it still owns.
 */
export const generationScoped: ReadonlySet<string> = new Set([
  "seen-markers",
  // P9b: held save commands and saves still on their way (`strategySaveKey`).
  "save-work",
]);

let clock = 0;
/** A point in this tab's order of events. Take one before a read is sent. */
export const generationTick = () => ++clock;

/**
 * The generation in force for this account: `undefined` before any read,
 * `null` while overlapping reads disagree.
 */
export const currentGeneration = (client: QueryClient, account: string) =>
  client.getQueryData<GenerationAuthority>(strategyGenerationKey(account))
    ?.generation;

/**
 * Whether a command made for `generation` may still be sent, and whether its
 * answer still speaks for this account's session. False once another
 * generation has been observed, and while none is in force.
 */
export const generationInForce = (
  client: QueryClient,
  account: string,
  generation: string,
) => currentGeneration(client, account) === generation;

/**
 * Where something established in `generation` stands now (F43-3). Asked again
 * after every await and just before a result is published, because the reads
 * a settlement starts can themselves observe a new generation.
 *
 * - `in-force`: it still speaks for the current state.
 * - `moved`: another generation is definitely in force; what was established
 *   belongs to a state that is gone.
 * - `ambiguous`: no generation is in force. Nothing can be concluded either
 *   way until a later read settles it.
 */
export function generationStanding(
  client: QueryClient,
  account: string,
  generation: string,
): "in-force" | "moved" | "ambiguous" {
  const current = currentGeneration(client, account);
  if (current === generation) return "in-force";
  return typeof current === "string" ? "moved" : "ambiguous";
}

/**
 * Records the generation one read of this account was answered in. `sentAt` is
 * the tick taken before the read was sent. Returns whether that generation is
 * the one in force afterwards.
 */
export function observeGeneration(
  client: QueryClient,
  account: string,
  generation: string,
  sentAt: number,
) {
  const key = strategyGenerationKey(account);
  const held = client.getQueryData<GenerationAuthority>(key);
  if (held?.generation === generation) return true;

  const put = (next: GenerationAuthority) => {
    // Never collected while the account is signed in; only its lifecycle drops it.
    client.setQueryDefaults(key, { gcTime: Infinity });
    client.setQueryData(key, next);
    client.removeQueries({
      queryKey: strategyPrivateKey(account),
      predicate: (query) =>
        generationScoped.has(query.queryKey[2] as string) &&
        query.queryKey[3] !== next.generation,
    });
  };

  if (held && sentAt <= held.since) {
    // Already on its way when the present state was established.
    if (held.retired.has(generation)) return false;
    if (held.generation === null && held.contenders.has(generation))
      return false;
    // Two reads that overlapped name different generations, and neither is
    // known to be the earlier one. The generation has changed; which one is
    // current waits for a read sent after this — after *this* contender was
    // heard of, so a read already on its way cannot settle it by naming an
    // older one. Answers naming known contenders returned above and move
    // nothing, so the boundary advances once per generation.
    put({
      generation: null,
      since: generationTick(),
      retired: held.retired,
      contenders: new Set([
        ...held.contenders,
        ...(held.generation === null ? [] : [held.generation]),
        generation,
      ]),
    });
    return false;
  }

  // The first read, or one sent after the present state was known: the
  // service is in this generation now, and whatever came before is over.
  const retired = new Set(held?.retired);
  if (held?.generation) retired.add(held.generation);
  for (const contender of held?.contenders ?? []) retired.add(contender);
  retired.delete(generation);
  put({ generation, since: generationTick(), retired, contenders: new Set() });
  return true;
}
