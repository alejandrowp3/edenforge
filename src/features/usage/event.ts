/** The pages and actions EdenForge counts. The endpoint refuses anything that is not on these lists. */
export const usagePages = [
  "/",
  "/teams",
  "/requests",
  "/s",
  "/t",
  "/r",
  "/privacy",
  "/guidelines",
  "/contact",
  "/credits",
  "/how-it-was-built",
] as const;
export const usageActions = [
  "page used",
  "collection started",
  "collection link created",
  "team created",
  "team completed",
  "team link created",
  "team copied",
  "request published",
  "proposal sent",
  "signed in",
] as const;

export const hostPattern = /^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63}){1,5}$/;
export const labelPattern = /^[a-z0-9_-]{1,40}$/i;

export type Usage = {
  event: "$pageview" | (typeof usageActions)[number];
  page: (typeof usagePages)[number];
  /** Host of the site the visit came from, never its full address. */
  referrer?: string;
  /** Labels in the links the owner posts: ?utm_source=facebook&utm_campaign=bosses */
  source?: string;
  campaign?: string;
};

/** Reads what may be sent about this page. The fragment holds the key of a shared link, so it is never looked at. */
export function usageFrom(
  event: Usage["event"],
  address: Pick<Location, "pathname" | "search" | "host">,
  cameFrom: string,
): Usage | null {
  const page = usagePages.find((known) => known === address.pathname);
  if (!page) return null;
  const query = new URLSearchParams(address.search);
  const referrer = URL.canParse(cameFrom) ? new URL(cameFrom).host : "";
  const source = query.get("utm_source") ?? "";
  const campaign = query.get("utm_campaign") ?? "";
  return {
    event,
    page,
    ...(referrer !== address.host &&
      hostPattern.test(referrer) && { referrer }),
    ...(labelPattern.test(source) && { source }),
    ...(labelPattern.test(campaign) && { campaign }),
  };
}
