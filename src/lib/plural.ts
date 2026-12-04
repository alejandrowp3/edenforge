/** Counted noun phrase such as "1 form" or "2 forms". */
export const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
/** Bare noun agreeing with a count, for text that already renders the number. */
export const noun = (n: number, one: string, many = `${one}s`) =>
  n === 1 ? one : many;
