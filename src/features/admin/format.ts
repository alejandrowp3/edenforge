const dayMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const number = new Intl.NumberFormat("en-US");

export const shortDay = (day: string) => dayMonth.format(new Date(day));
export const asOf = (instant: string) =>
  `${clock.format(new Date(instant))} UTC, ${shortDay(instant)}`;
export const whole = (value: number) => number.format(value);
/** Binary units, as PostgreSQL's pg_size_pretty reports them. */
export const size = (bytes: number) => {
  const megabytes = bytes / 1_048_576;
  return `${megabytes < 10 ? megabytes.toFixed(1) : whole(Math.round(megabytes))} MB`;
};
