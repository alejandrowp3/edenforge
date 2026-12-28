// Apps that open links in a browser of their own. Google refuses to sign anyone in there ("disallowed_useragent"), so
// the player is told before they try. https://developers.google.com/identity/protocols/oauth2/policies
const apps = [
  ["Messenger", /MessengerForiOS|Orca-Android|FB_IAB\/MESSENGER/i],
  ["Instagram", /\bInstagram\b/],
  ["Facebook", /\bFBAN\/|\bFBAV\/|\bFB_IAB\//],
  // Any other Android app that shows pages in a WebView says so.
  ["this app", /; wv\)/],
] as const;

/** The app whose built-in browser this is, or null in an ordinary browser. */
export const inAppBrowser = (userAgent: string) =>
  apps.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? null;

/** This page's address to open elsewhere, without the click label Facebook adds or the result of a sign-in that failed here. */
export function addressToOpen(href: string) {
  const url = new URL(href);
  url.searchParams.delete("fbclid");
  url.searchParams.delete("auth");
  return url.href;
}
