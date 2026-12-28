import { usageFrom, type Usage } from "./event.ts";

const key = "edenforge-usage-off";
const listeners = new Set<() => void>();

export function subscribeUsageChoice(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export function usageIsOff() {
  try {
    return window.localStorage.getItem(key) !== null;
  } catch {
    // A choice that cannot be read could be a refusal.
    return true;
  }
}

/** Returns whether the browser kept the choice. */
export function setUsageOff(off: boolean) {
  try {
    if (off) window.localStorage.setItem(key, "1");
    else window.localStorage.removeItem(key);
  } catch {
    return false;
  }
  for (const notify of listeners) notify();
  return true;
}

/** Counts a visit or an action. It never blocks or fails what the player is doing. */
export function recordUsage(event: Usage["event"]) {
  if (!process.env.EDENFORGE_USAGE || navigator.webdriver || usageIsOff())
    return;
  const usage = usageFrom(event, window.location, document.referrer);
  if (!usage) return;
  void fetch("/api/usage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(usage),
    // Leaves the session cookie out, and lets the request finish if the page is closing.
    credentials: "omit",
    keepalive: true,
    referrerPolicy: "no-referrer",
  }).catch(() => {});
}

const reached = new Set<string>();

/** Undoing a goal and reaching it again without leaving the site is still one goal. */
export function recordOnce(event: Usage["event"], subject: string) {
  const goal = event + ":" + subject;
  if (reached.has(goal)) return;
  reached.add(goal);
  recordUsage(event);
}
