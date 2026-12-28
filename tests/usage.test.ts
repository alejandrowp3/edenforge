import assert from "node:assert/strict";
import { test } from "node:test";
import { usageFrom, usagePages } from "../src/features/usage/event.ts";
import { posthogEvent, usageSchema } from "../src/features/usage/posthog.ts";

const token = "Ab3_-".repeat(6) + "Zz";
const at = (address: string) => {
  const { pathname, search, host, hash } = new URL(
    address,
    "https://edenforge.vercel.app",
  );
  return { pathname, search, host, hash };
};
const visitor = {
  ip: "203.0.113.7",
  browser: "Synthetic browser",
  device: "Mobile",
  host: "edenforge.vercel.app",
};

test("a visit carries a known page, the site it came from and the owner's label, and nothing else of the address", () => {
  const usage = usageFrom(
    "$pageview",
    at(
      `/t?utm_source=facebook&utm_campaign=bosses&fbclid=${token}&q=private#s=${token}`,
    ),
    `https://l.facebook.com/l.php?u=private&h=${token}`,
  );
  assert.deepEqual(usage, {
    event: "$pageview",
    page: "/t",
    referrer: "l.facebook.com",
    source: "facebook",
    campaign: "bosses",
  });
  const sent = JSON.stringify(posthogEvent(usage!, visitor));
  assert.doesNotMatch(sent, new RegExp(`${token}|private|fbclid|#`));
});

test("unknown pages are not counted, and an unexpected label or referrer is left out", () => {
  for (const page of ["/admin", "/admin-preview", "/auth/complete", "/t/x"])
    assert.equal(usageFrom("$pageview", at(page), ""), null, page);
  for (const page of usagePages)
    assert.deepEqual(
      usageFrom(
        "$pageview",
        at(`${page}?utm_source=a%20name%40example.com`),
        "https://edenforge.vercel.app/teams",
      ),
      { event: "$pageview", page },
    );
});

test("the endpoint refuses anything outside the two lists", () => {
  const good = { event: "team created", page: "/teams" };
  assert.ok(usageSchema.safeParse(good).success);
  for (const bad of [
    { ...good, event: "team named Ulf" },
    { ...good, page: `/t#s=${token}` },
    { ...good, note: "typed text" },
    { ...good, referrer: "https://example.com/page" },
    { ...good, source: "a name" },
    null,
  ])
    assert.equal(
      usageSchema.safeParse(bad).success,
      false,
      JSON.stringify(bad),
    );
});

test("PostHog gets the marks that make it drop the address and browser, and no lasting identity", () => {
  const { distinct_id, properties } = posthogEvent(
    { event: "team created", page: "/teams" },
    visitor,
  );
  assert.equal(distinct_id, "$posthog_cookieless");
  assert.equal(properties.$cookieless_mode, true);
  assert.equal(properties.$process_person_profile, false);
  assert.equal(properties.$ip, visitor.ip);
  assert.equal(properties.$raw_user_agent, visitor.browser);
  assert.equal(properties.$referring_domain, "$direct");
});
