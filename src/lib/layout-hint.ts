/**
 * Which layout each screen last showed on this device, so its loading placeholder can take the same shape. Some of it
 * cannot be known while loading: whether there are teams yet, or whether an account is signed in. Tokens on
 * `<html data-ef-layout>`, matched by `data-when` in styles/skeleton.css. Set before the first paint by an inline script,
 * like the Collection view (features/collection/view-attribute.ts). Presentation only: never names, counts or content.
 */
const key = "edenforge-layout";

export const layoutTokens = [
  // The Collection with its first-visit notice, or already started; and the Refresh button of a Cloud collection.
  "collection-first",
  "collection-started",
  "collection-cloud",
  // Team Builder: the empty table, one team or several (a tab for each); whether it opens on the list of them instead of
  // on one, and that list's filters by purpose; the Cloud controls; and the Published links button.
  "teams-none",
  "teams-one",
  "teams-many",
  "teams-library",
  "teams-purposes",
  "teams-cloud",
  "teams-sharing",
  // Requests: the invitation to sign in, or an account's own page.
  "requests-guest",
  "requests-account",
] as const;
export type LayoutToken = (typeof layoutTokens)[number];

const known = (token: string): token is LayoutToken =>
  (layoutTokens as readonly string[]).includes(token);

/**
 * Replaces what is remembered for one screen. The other screens keep theirs: on the page what it shows now, in storage
 * only what they saved themselves. So a first guess is never kept as if it had been seen, and two tabs do not undo each
 * other.
 */
export function rememberLayout(...tokens: LayoutToken[]) {
  const screen = tokens[0].split("-")[0] + "-";
  const root = document.documentElement;
  const update = (now: string | null | undefined) =>
    [
      ...(now ?? "")
        .split(" ")
        .filter((token) => known(token) && !token.startsWith(screen)),
      ...tokens,
    ].join(" ");
  root.dataset.efLayout = update(root.dataset.efLayout);
  try {
    const saved = window.localStorage.getItem(key);
    const next = update(saved);
    if (saved !== next) window.localStorage.setItem(key, next);
  } catch {
    // Only the shape of a placeholder: keep it for this page.
  }
}

/** Whether one of these is what this device last showed. In the browser only. */
export const layoutRemembered = (...tokens: LayoutToken[]) => {
  const now = (document.documentElement.dataset.efLayout ?? "").split(" ");
  return tokens.some((token) => now.includes(token));
};

/** With nothing remembered: what a new visitor sees, unless this device already keeps a collection or teams. */
export const layoutHintScript = `(function(){var r=document.documentElement,k=${JSON.stringify(layoutTokens)},t=[],c=0,g=0;try{var s=localStorage;c=s.getItem("edenforge-collection");g=s.getItem("edenforge-guest-teams");t=(s.getItem(${JSON.stringify(key)})||"").split(" ").filter(function(x){return k.indexOf(x)>-1})}catch(e){}function d(p,v){t.some(function(x){return x.indexOf(p)===0})||t.push(p+v)}d("collection-",c?"started":"first");d("teams-",g?"one":"none");d("requests-","guest");r.dataset.efLayout=t.join(" ")})()`;
