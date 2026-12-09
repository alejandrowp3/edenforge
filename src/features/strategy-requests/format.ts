import { requestDurationDays } from "./limits.ts";
import type { StrategySnapshot } from "./schema.ts";

export type RequestStatus = "open" | "closed" | "expired";

export const durationChoices = requestDurationDays.map((days) => ({
  value: days,
  label: `${days} days`,
}));
/** The approved default. A new request lasts 30 days unless the owner says otherwise. */
export const defaultDuration = 30 as (typeof requestDurationDays)[number];

export function shortDate(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Whole days remaining, never negative. An expired request reads 0. */
export function daysLeft(expiresAt: string, now = Date.now()) {
  const remaining = new Date(expiresAt).getTime() - now;
  return remaining <= 0 ? 0 : Math.ceil(remaining / 86_400_000);
}

/** The date a duration chosen now would end on, for the choice hints. */
export function endsOn(days: number, now = new Date()) {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  return shortDate(date);
}

export const statusLabel: Record<RequestStatus, string> = {
  open: "Open",
  closed: "Closed",
  expired: "Expired",
};

/** The one-line state under a title: when it ends, or that it already has. */
export function statusLine(status: RequestStatus, expiresAt: string) {
  if (status === "closed") return "Closed";
  if (status === "expired") return `Ended ${shortDate(expiresAt)}`;
  const left = daysLeft(expiresAt);
  return `Ends ${shortDate(expiresAt)} · ${left} ${left === 1 ? "day" : "days"} left`;
}

/**
 * What a visitor learns from this snapshot. An undisclosed field reads
 * "unknown"; it never reads "no", "none" or zero, because the snapshot carries
 * no value for it at all.
 */
export function disclosureSummary(snapshot: StrategySnapshot) {
  const { stellar, rarity, points } = snapshot.disclosure;
  const forms = snapshot.forms.length;
  return [
    `${forms} ${forms === 1 ? "form" : "forms"}`,
    `awakening ${stellar ? "shown" : "unknown"}`,
    `rarity ${rarity ? "shown" : "unknown"}`,
    `points ${points ? "shown" : "unknown"}`,
  ].join(" · ");
}

/** Counts only what the snapshot actually discloses. */
export function awakenedCount(snapshot: StrategySnapshot) {
  return snapshot.disclosure.stellar
    ? snapshot.forms.filter((form) => form.awakened === true).length
    : null;
}
