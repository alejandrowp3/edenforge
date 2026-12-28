import { z } from "zod";
import {
  hostPattern,
  labelPattern,
  usageActions,
  usagePages,
  type Usage,
} from "./event.ts";

export const usageSchema: z.ZodType<Usage> = z.strictObject({
  event: z.enum(["$pageview", ...usageActions]),
  page: z.enum(usagePages),
  referrer: z.string().regex(hostPattern).optional(),
  source: z.string().regex(labelPattern).optional(),
  campaign: z.string().regex(labelPattern).optional(),
});

/**
 * The event PostHog receives. `$ip` and `$raw_user_agent` only feed its cookieless visitor code, which changes daily;
 * PostHog drops both before storing the event. It discards the whole event unless the project has cookieless tracking on.
 */
export function posthogEvent(
  usage: Usage,
  visitor: { ip: string; browser: string; device: string; host: string },
) {
  const { event, page, referrer = "$direct", source, campaign } = usage;
  return {
    event,
    distinct_id: "$posthog_cookieless",
    properties: {
      $cookieless_mode: true,
      $process_person_profile: false,
      $geoip_disable: true,
      $ip: visitor.ip,
      $raw_user_agent: visitor.browser,
      $host: visitor.host,
      $current_url: `https://${visitor.host}${page}`,
      $pathname: page,
      $device_type: visitor.device,
      $referring_domain: referrer,
      $referrer: referrer === "$direct" ? referrer : `https://${referrer}/`,
      ...(source && { utm_source: source }),
      ...(campaign && { utm_campaign: campaign }),
    },
  };
}
