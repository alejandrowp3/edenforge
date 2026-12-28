import assert from "node:assert/strict";
import { test } from "node:test";
import { usageFrom, usagePages } from "../src/features/usage/event.ts";
import { posthogEvent, usageSchema } from "../src/features/usage/posthog.ts";
import {
  recordOnce,
  recordUsage,
  setUsageOff,
} from "../src/features/usage/record.ts";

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

test("a browser that refused is never counted, and what is sent carries no cookie or address", (t) => {
  const stored = new Map<string, string>();
  const calls: [string, RequestInit][] = [];
  let readable = true;
  const storage = {
    getItem(key: string) {
      if (!readable) throw new Error("blocked");
      return stored.get(key) ?? null;
    },
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  };
  const page = Object.assign(globalThis, {
    window: { location: at(`/t#s=${token}`), localStorage: storage },
    document: { referrer: "" },
  }) as Record<string, unknown>;
  process.env.EDENFORGE_USAGE = "1";
  t.after(() => {
    delete page.window;
    delete page.document;
    delete process.env.EDENFORGE_USAGE;
  });
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    return new Response(null, { status: 204 });
  });

  recordUsage("$pageview");
  assert.equal(calls.length, 1);
  const [url, init] = calls[0]!;
  assert.equal(url, "/api/usage");
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.equal(init.body, JSON.stringify({ event: "$pageview", page: "/t" }));

  assert.ok(setUsageOff(true));
  recordUsage("$pageview");
  readable = false;
  recordUsage("$pageview");
  readable = true;
  assert.equal(calls.length, 1);

  assert.ok(setUsageOff(false));
  recordOnce("team completed", "synthetic-a");
  recordOnce("team completed", "synthetic-a");
  recordOnce("team completed", "synthetic-b");
  assert.equal(calls.length, 3);

  delete process.env.EDENFORGE_USAGE;
  recordUsage("$pageview");
  assert.equal(calls.length, 3);
});
