import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import config from "../next.config.ts";
import {
  documentCspSource,
  requestCsp,
  requestCspHeader,
  requestCspMode,
} from "../src/features/strategy-requests/csp.ts";
import {
  buildCollectionTiles,
  filterTiles,
} from "../src/features/strategy-requests/public-collection.ts";
import {
  publicRequestSchema,
  readRequestToken,
  strategyCommandSchema,
  previewSchema,
} from "../src/features/strategy-requests/api.ts";
import {
  InstallationUnavailable,
  RequestUnavailable,
  resolveRequest,
  TransportFailure,
} from "../src/features/strategy-requests/public-request.ts";
import {
  canRemember,
  clearRequestReturn,
  clearRequestWelcome,
  readRequestReturn,
  readRequestWelcome,
  rememberRequestReturn,
  rememberRequestWelcome,
  requestLinkFor,
  requestReturnKey,
  requestWelcomeKey,
} from "../src/features/strategy-requests/public-return.ts";
import { catalogSchema } from "../src/features/catalog/schema.ts";

const token = "Ab1_-Ab1_-Ab1_-Ab1_-Ab1_-Ab1_-Ab";
assert.equal(token.length, 32);
const demo = catalogSchema.parse(
  JSON.parse(readFileSync("public/data/characters.v1.json", "utf8")),
);

/* ------------------------------------------------------------------ capability in the fragment */

test("only a well-formed fragment is a capability", () => {
  assert.equal(readRequestToken(`#r=${token}`), token);
  for (const bad of [
    "",
    "#",
    "#r=",
    `#r=${token}&x=1`,
    `#r=${token}x`,
    `#r=${token.slice(1)}`,
    `#s=${token}`,
    `r=${token}`,
    `#R=${token}`,
    `#r=${token.replace("A", "+")}`,
    `#r=${token}%20`,
    `#r= ${token.slice(1)}`,
    `?r=${token}`,
  ])
    assert.equal(readRequestToken(bad), null, bad);
});

test("a link is only ever written with the capability in the fragment", () => {
  const link = requestLinkFor(token);
  assert.equal(link, `/r#r=${token}`);
  const url = new URL(link, "https://example.test");
  assert.equal(url.search, "");
  assert.equal(url.pathname, "/r");
});

/* ------------------------------------------------------------------ the resolver client */

const reply = (status: number, body?: unknown) =>
  (async () =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
    })) as unknown as typeof fetch;
const signal = new AbortController().signal;
const openBody = {
  status: "open",
  id: "01990000-0000-7000-8000-000000000001",
  title: "A request",
  description: "Help",
  constraints: ["one", 2, "", "three"],
  videos: [{ id: "dQw4w9WgXcQ" }],
  snapshot: {
    version: 1,
    disclosure: { stellar: false, rarity: false, points: false },
    forms: [],
  },
  snapshotVersion: 1,
  expiresAt: "2030-01-01T00:00:00.789012+00:00",
};

test("the resolve call carries the capability in the body only", async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const fetcher = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify(openBody), { status: 200 });
  }) as unknown as typeof fetch;
  const result = await resolveRequest(token, signal, fetcher);
  assert.equal(seen?.url, "/api/strategy-requests/resolve");
  assert.ok(!seen!.url.includes(token) && !seen!.url.includes("?"));
  assert.equal(seen?.init.method, "POST");
  assert.equal(seen?.init.cache, "no-store");
  assert.equal(seen?.init.credentials, "omit");
  assert.equal(seen?.init.referrerPolicy, "no-referrer");
  // It also asks whether a team can be sent without an account; a server that does not say means it cannot.
  assert.deepEqual(JSON.parse(String(seen?.init.body)), {
    token,
    guests: true,
  });
  assert.equal(result.status, "open");
  // Plain text only: anything that is not a non-empty string is dropped rather than rendered.
  if (result.status === "open")
    assert.deepEqual(result.constraints, ["one", "three"]);
});

test("closed and expired answers carry a title and nothing else", async () => {
  assert.deepEqual(
    await resolveRequest(
      token,
      signal,
      reply(200, { status: "closed", title: "T" }),
    ),
    { status: "closed", title: "T" },
  );
  assert.deepEqual(
    await resolveRequest(
      token,
      signal,
      reply(200, { status: "expired", title: "T" }),
    ),
    { status: "expired", title: "T" },
  );
  // A server that ever leaked more than that is not rendered: the strict contract refuses it.
  for (const leaky of [
    { status: "closed", title: "T", snapshot: { forms: [] } },
    { status: "expired", title: "T", videos: [] },
    { status: "closed", title: "T", id: "x" },
  ])
    await assert.rejects(
      resolveRequest(token, signal, reply(200, leaky)),
      RequestUnavailable,
    );
});

test("every kind of unavailable link is the same failure, and the installation is a different one", async () => {
  for (const unavailable of [
    reply(404, { error: "request-unavailable" }),
    reply(404),
    reply(200, { status: "open" }),
    reply(200, { status: "mystery", title: "x" }),
    reply(200, []),
    reply(200, null),
  ])
    await assert.rejects(
      resolveRequest(token, signal, unavailable),
      RequestUnavailable,
    );
  await assert.rejects(
    resolveRequest(
      token,
      signal,
      reply(503, { error: "strategy-requests-unavailable" }),
    ),
    InstallationUnavailable,
  );
});

test("transport failures are recoverable and carry no capability", async () => {
  for (const [fetcher, limited] of [
    [reply(429, { error: "rate-limited" }), true],
    [reply(500), false],
    [reply(502), false],
    [reply(401), false],
    [
      (async () => {
        throw new TypeError("network " + token);
      }) as unknown as typeof fetch,
      false,
    ],
    [
      (async () =>
        new Response("<html>", { status: 200 })) as unknown as typeof fetch,
      false,
    ],
  ] as const) {
    const error = await resolveRequest(token, signal, fetcher).catch((e) => e);
    assert.ok(error instanceof TransportFailure);
    assert.equal(error.limited, limited);
    assert.ok(
      !String(error.message).includes(token),
      "the message never carries the capability",
    );
  }
});

test("a lookup the page cancelled is an abort, not a failure", async () => {
  const controller = new AbortController();
  controller.abort();
  const fetcher = (async () => {
    throw new DOMException("aborted", "AbortError");
  }) as unknown as typeof fetch;
  await assert.rejects(
    resolveRequest(token, controller.signal, fetcher),
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
});

/* ------------------------------------------------------------------ the way back from signing in */

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

test("the way back is the fragment link, remembered briefly in this tab only", () => {
  const storage = memory();
  assert.equal(rememberRequestReturn(storage, token, 1000), true);
  assert.deepEqual(JSON.parse(storage.data.get(requestReturnKey)!), {
    token,
    at: 1000,
  });
  assert.equal(readRequestReturn(storage, 1000 + 29 * 60_000), token);
  assert.equal(
    readRequestReturn(storage, 1000 + 31 * 60_000),
    null,
    "an expired marker is not followed",
  );
  assert.equal(readRequestReturn(storage, 500), null, "never from the future");
  assert.equal(requestLinkFor(token), `/r#r=${token}`);
  assert.ok(!requestLinkFor(token).includes("?"));
  clearRequestReturn(storage);
  assert.equal(readRequestReturn(storage, 1000), null);
});

test("a malformed or tampered remembered capability is never followed", () => {
  const storage = memory();
  assert.equal(rememberRequestReturn(storage, "short", 1), false);
  assert.equal(
    storage.data.size,
    0,
    "an invalid capability is not even stored",
  );
  for (const raw of [
    "{",
    "[]",
    JSON.stringify({ token: "../../evil", at: 1 }),
    JSON.stringify({ token: token + "x", at: 1 }),
    JSON.stringify({ token, at: "1" }),
    JSON.stringify({ at: 1 }),
  ]) {
    storage.setItem(requestReturnKey, raw);
    assert.equal(readRequestReturn(storage, 2), null, raw);
    storage.setItem(requestWelcomeKey, raw);
    assert.equal(readRequestWelcome(storage, 2), null, raw);
  }
});

test("the welcome note is one-shot, short-lived and separate from the return marker", () => {
  const storage = memory();
  assert.equal(rememberRequestWelcome(storage, token, 1000), true);
  assert.equal(readRequestWelcome(storage, 1000 + 119_000), token);
  assert.equal(
    readRequestWelcome(storage, 1000 + 121_000),
    null,
    "two minutes",
  );
  assert.equal(
    readRequestReturn(storage, 1001),
    null,
    "it is not a return marker",
  );
  clearRequestWelcome(storage);
  assert.equal(readRequestWelcome(storage, 1001), null);
});

test("storage that throws or is missing degrades to nothing remembered, never to an error", () => {
  const broken = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.equal(rememberRequestReturn(broken, token), false);
  assert.equal(readRequestReturn(broken), null);
  assert.doesNotThrow(() => clearRequestReturn(broken));
  assert.equal(rememberRequestWelcome(broken, token), false);
  assert.equal(readRequestWelcome(broken), null);
  assert.doesNotThrow(() => clearRequestWelcome(broken));
  assert.equal(canRemember(broken), false);
  assert.equal(canRemember(memory()), true);
});

/* ------------------------------------------------------------------ what the visitor sees of the collection */

const [first, second] = demo.forms;
const snapshot = (
  forms: {
    formId: string;
    awakened: boolean | null;
    rarity: number | null;
    points: number | null;
  }[],
  disclosure = { stellar: true, rarity: true, points: false },
) => ({ version: 1 as const, disclosure, forms });

test("undisclosed values stay unknown and a missing form is shown, not hidden", () => {
  const tiles = buildCollectionTiles(
    snapshot([
      { formId: first.id, awakened: true, rarity: 5, points: null },
      {
        formId: "not-in-this-catalog",
        awakened: false,
        rarity: 3,
        points: null,
      },
      { formId: second.id, awakened: null, rarity: null, points: null },
    ]),
    demo,
  );
  assert.equal(tiles.length, 3);
  const known = tiles.find((t) => t.formId === first.id)!;
  // The first catalog form has no confirmed eligibility, so its recorded awakening is not shown as a fact.
  assert.equal(first.stellar, undefined);
  assert.equal(known.awakening, "Awakened, not confirmed");
  const eligible = demo.forms.find((form) => form.stellar === true)!;
  const [confirmed] = buildCollectionTiles(
    snapshot([
      { formId: eligible.id, awakened: true, rarity: 5, points: null },
    ]),
    demo,
  );
  assert.equal(confirmed.awakening, "Awakened");
  assert.equal(known.rarity, "5★");
  assert.equal(known.points, "Points unknown");
  assert.ok(known.known && known.name === first.name);
  const missing = tiles.find((t) => t.formId === "not-in-this-catalog")!;
  assert.ok(!missing.known);
  assert.equal(missing.name, "Unknown form");
  assert.equal(missing.detail, "not-in-this-catalog");
  const hidden = tiles.find((t) => t.formId === second.id)!;
  // This one can be awakened, so the requester sees it unmarked and so does the visitor.
  assert.equal(second.stellar, true);
  assert.equal(hidden.awakening, "Not marked as awakened");
  assert.equal(hidden.rarity, "Rarity unknown");
  assert.equal(hidden.points, "Points unknown");
  for (const t of tiles) {
    assert.ok(
      !/\bno\b/i.test(t.label.replace(/No awakening/g, "")),
      `never says "no": ${t.label}`,
    );
    assert.ok(!/\b0 points\b/.test(t.label), `never invents zero: ${t.label}`);
  }
});

test("a star is empty for whoever could be awakened and is not marked, and only when stars are shown", () => {
  const eligible = demo.forms.find((form) => form.stellar === true)!;
  const star = (formId: string, awakened: boolean | null, stellar = true) => {
    const [tile] = buildCollectionTiles(
      snapshot([{ formId, awakened, rarity: null, points: null }], {
        stellar,
        rarity: true,
        points: false,
      }),
      demo,
    );
    return [tile.badges.awakened, tile.awakening];
  };
  // Marking a character as owned leaves the awakening unrecorded: that is the usual case, not an unknown one.
  assert.deepEqual(star(eligible.id, null), [false, "Not marked as awakened"]);
  assert.deepEqual(star(eligible.id, false), [false, "Not awakened"]);
  assert.deepEqual(star(eligible.id, true), [true, "Awakened"]);
  assert.deepEqual(star(first.id, null), [null, "Awakening unknown"]);
  assert.deepEqual(star(eligible.id, null, false), [null, "Awakening unknown"]);
});

test("a name is found without its accents and with the badge of its style", () => {
  const form = demo.forms.find((f) => f.style === "AS")!;
  const tiles = buildCollectionTiles(
    snapshot([{ formId: form.id, awakened: null, rarity: null, points: null }]),
    { ...demo, forms: [{ ...form, name: "Suzuné" }] },
  );
  assert.equal(filterTiles(tiles, "suzune as").length, 1);
  assert.equal(filterTiles(tiles, "suzuné another").length, 1);
  assert.equal(filterTiles(tiles, "suzune es").length, 0);
});

test("zero points is a value, and a value is not confused with unknown", () => {
  const [tile] = buildCollectionTiles(
    snapshot([{ formId: first.id, awakened: false, rarity: 2, points: 0 }], {
      stellar: true,
      rarity: true,
      points: true,
    }),
    demo,
  );
  assert.equal(tile.points, "0 points");
  assert.notEqual(tile.points, "Points unknown");
});

test("tiles are ordered by name", () => {
  const tiles = buildCollectionTiles(
    snapshot(
      demo.forms
        .slice(0, 30)
        .reverse()
        .map((f) => ({
          formId: f.id,
          awakened: null,
          rarity: null,
          points: null,
        })),
      { stellar: false, rarity: false, points: false },
    ),
    demo,
  );
  const names = tiles.map((t) => t.name);
  assert.deepEqual(
    names,
    [...names].sort((a, b) => a.localeCompare(b, "en")),
  );
});

/* ------------------------------------------------------------------ route-scoped CSP and headers */

test("the policy allows the player host and nothing else beyond what the page needs", () => {
  const policy = requestCsp({});
  assert.match(
    policy,
    /(^|; )frame-src https:\/\/www\.youtube-nocookie\.com(;|$)/,
  );
  assert.match(policy, /(^|; )default-src 'self'(;|$)/);
  assert.match(policy, /(^|; )connect-src 'self'(;|$)/);
  assert.match(policy, /(^|; )object-src 'none'(;|$)/);
  assert.match(policy, /(^|; )frame-ancestors 'none'(;|$)/);
  assert.match(policy, /(^|; )base-uri 'self'(;|$)/);
  assert.ok(
    !/unsafe-eval|\*|http:|youtube\.com|google|ytimg/.test(policy),
    policy,
  );
  assert.ok(!/(^|; )frame-src[^;]*'self'/.test(policy), "no frame-src 'self'");
});

test("an artwork host is the only extra image origin, and only as a plain https origin", () => {
  assert.match(
    requestCsp({
      NEXT_PUBLIC_ARTWORK_BASE_URL: "https://art.example.test/path/",
    }),
    /img-src 'self' data: blob: https:\/\/art\.example\.test(;|$)/,
  );
  for (const bad of [
    "http://art.example.test/",
    "https://user:pw@art.example.test/",
    "javascript:alert(1)",
    "not a url",
    "",
  ])
    assert.ok(
      !/img-src[^;]*(art\.example|javascript)/.test(
        requestCsp({ NEXT_PUBLIC_ARTWORK_BASE_URL: bad }),
      ),
      bad,
    );
});

test("report-only comes first, enforcement is explicit, and unknown values never enforce", () => {
  assert.equal(requestCspMode({}), "report-only");
  assert.equal(requestCspMode({ EDENFORGE_REQUEST_CSP: "enforce" }), "enforce");
  assert.equal(requestCspMode({ EDENFORGE_REQUEST_CSP: "off" }), "off");
  for (const odd of ["", "ENFORCE", "true", "1", "report-only", "yes"])
    assert.equal(
      requestCspMode({ EDENFORGE_REQUEST_CSP: odd }),
      "report-only",
      odd,
    );
  assert.equal(
    requestCspHeader({})?.key,
    "Content-Security-Policy-Report-Only",
  );
  assert.equal(
    requestCspHeader({ EDENFORGE_REQUEST_CSP: "enforce" })?.key,
    "Content-Security-Policy",
  );
  assert.equal(requestCspHeader({ EDENFORGE_REQUEST_CSP: "off" }), null);
});

test("one policy for every document (P10-A); /s, /t, /r and /admin keep exactly their two protections", async () => {
  const rules = await config.headers!();
  const bySource = new Map(
    rules.map((r) => [r.source, r.headers.map((h) => `${h.key}: ${h.value}`)]),
  );
  const base = [
    "Referrer-Policy: no-referrer",
    "X-Robots-Tag: noindex, nofollow",
  ];
  assert.deepEqual(bySource.get("/s"), base);
  assert.deepEqual(bySource.get("/t"), base);
  assert.deepEqual(bySource.get("/r"), base);
  assert.deepEqual(bySource.get("/admin"), base);
  const documents = bySource.get(documentCspSource)!;
  assert.deepEqual(documents, [
    `Content-Security-Policy-Report-Only: ${requestCsp({})}`,
  ]);
  // The only other rule caches versioned artwork.
  assert.deepEqual(bySource.get("/art/:path*"), [
    "Cache-Control: public, max-age=31536000, immutable",
  ]);
  assert.equal(rules.length, 6, "no other rule exists");
  // The document rule covers every page and no API route or build file.
  const matcher = new RegExp(
    "^/" + documentCspSource.slice("/:path".length) + "$",
  );
  for (const page of [
    "/",
    "/requests",
    "/teams",
    "/r",
    "/s",
    "/t",
    "/admin",
    "/auth/complete",
    "/local-catalog/x.webp",
  ])
    assert.ok(matcher.test(page), page);
  for (const other of [
    "/api/strategy-requests/resolve",
    "/api/teams",
    "/_next/static/chunks/a.js",
  ])
    assert.ok(!matcher.test(other), other);
});

/* ------------------------------------------------------------------ source guards */

test("the public page keeps the capability and the response out of storage, logs and URLs", () => {
  const page = readFileSync(
    "src/features/strategy-requests/public-page.tsx",
    "utf8",
  );
  const resolver = readFileSync(
    "src/features/strategy-requests/public-request.ts",
    "utf8",
  );
  for (const [name, source] of [
    ["page", page],
    ["resolver", resolver],
  ] as const) {
    assert.ok(
      !/localStorage|indexedDB|document\.cookie/.test(source),
      `${name}: no persistent storage`,
    );
    assert.ok(
      !/console\.(log|info|warn|error|debug)/.test(source),
      `${name}: no logging`,
    );
    assert.ok(
      !/\bsendBeacon\b|analytics|gtag|posthog/i.test(source),
      `${name}: no analytics`,
    );
  }
  assert.ok(
    !/(?<![A-Za-z])fetch\(/.test(page),
    "the page reaches the network only through the resolver",
  );
  // session storage is reached only through the return module's guarded store, never directly (the property itself can
  // throw), and with no ad-hoc keys
  assert.ok(!/\bsessionStorage\b/.test(page));
  assert.match(page, /sessionStore\(\)/);
  assert.ok(!/Item\(["'`]/.test(page), "no ad-hoc storage keys");
  // closed and expired render through their own component, which has no snapshot, video or catalog input
  assert.match(page, /function Ended\(\{\s*status,\s*title,?\s*\}/);
  assert.match(page, /enabled: open/, "the catalog waits for an open request");
  // the query key is opaque: the capability is not part of any cache key
  assert.match(page, /crypto\.randomUUID\(\)/);
  assert.ok(!/queryKey: \[[^\]]*token/.test(page));
});

test("the player is rendered only through the shared VideoCard", () => {
  const page = readFileSync(
    "src/features/strategy-requests/public-page.tsx",
    "utf8",
  );
  assert.match(page, /<VideoCard/);
  assert.ok(
    !/<iframe|youtube-nocookie|youtube\.com|ytimg/.test(page),
    "the page builds no embed URL of its own",
  );
});

test("the route is a plain shell: no fixture, no capability, no gate decided on the server", () => {
  const route = readFileSync("src/app/r/page.tsx", "utf8");
  assert.match(route, /referrer: "no-referrer"/);
  assert.match(route, /robots: \{ index: false, follow: false \}/);
  assert.ok(!/ui-lab|fixture|searchParams|headers\(\)|cookies\(\)/.test(route));
});

/* ------------------------------------------------------------------ the canonical resolver contract */

// A real resolve_strategy_request answer: jsonb built from a timestamptz, in PostgreSQL's own text form. The open body is
// exactly the public fields; the snapshot is a real projection (two owned forms, points undisclosed).
const realOpen = (expiresAt: string) => ({
  id: "01a25cbf-667e-75a0-bd0b-7cebdb1eaed0",
  title: "Beat the Corrupted Guardian without healing",
  status: "open",
  videos: [
    { id: "dQw4w9WgXcQ", note: "How the first phase should look", start: 75 },
    { id: "9bZkp7q19f0" },
  ],
  snapshot: {
    forms: [
      { formId: "aisha", points: null, rarity: 2, awakened: true },
      { formId: "akane", points: null, rarity: 3, awakened: false },
    ],
    version: 1,
    disclosure: { points: false, rarity: true, stellar: true },
  },
  expiresAt,
  constraints: ["No healer in the formation", "Under 25 turns"],
  description: "Synthetic request.\n\nNo healer, two enrages.",
  snapshotVersion: 1,
});

test("publicRequestSchema accepts every timestamp form PostgreSQL writes into jsonb", () => {
  for (const expiresAt of [
    "2027-01-08T12:34:56.789012+00:00", // the form that failed: microseconds and a numeric offset
    "2027-01-08T12:34:56.78901+00:00", // PostgreSQL trims trailing zeros
    "2027-01-08T12:34:56.7+00:00",
    "2027-01-08T12:34:56+00:00", // whole seconds carry no fraction
    "2027-01-08T12:34:56.789012-05:00", // a session time zone other than UTC
    "2027-01-08T12:34:56.789012+05:30",
    "2027-01-08T12:34:56.789Z", // the older form still parses
  ])
    assert.equal(
      publicRequestSchema.safeParse(realOpen(expiresAt)).success,
      true,
      expiresAt,
    );
});

test("publicRequestSchema still refuses what is not an instant, and anything beyond the public fields", () => {
  for (const expiresAt of [
    "2027-01-08 12:34:56+00",
    "2027-01-08",
    "soon",
    "",
    5,
    null,
    undefined,
  ])
    assert.equal(
      publicRequestSchema.safeParse({ ...realOpen("x"), expiresAt }).success,
      false,
      String(expiresAt),
    );
  for (const extra of [
    { owner: "someone" },
    { ownerId: "x" },
    { linkGeneration: 1 },
    { revision: 2 },
  ])
    assert.equal(
      publicRequestSchema.safeParse({
        ...realOpen("2027-01-08T12:34:56+00:00"),
        ...extra,
      }).success,
      false,
    );
  assert.equal(
    publicRequestSchema.safeParse({
      status: "closed",
      title: "T",
      snapshot: { forms: [] },
    }).success,
    false,
  );
  assert.equal(
    publicRequestSchema.safeParse({ status: "expired", title: "T", videos: [] })
      .success,
    false,
  );
  assert.equal(
    publicRequestSchema.safeParse({ status: "closed", title: "T" }).success,
    true,
  );
  assert.equal(
    publicRequestSchema.safeParse({ status: "expired", title: "T" }).success,
    true,
  );
});

test("the page's resolver client reads the real answer through that one schema", async () => {
  for (const expiresAt of [
    "2030-01-01T00:00:00.789012+00:00",
    "2030-01-01T00:00:00+00:00",
  ]) {
    const result = await resolveRequest(
      token,
      signal,
      reply(200, realOpen(expiresAt)),
    );
    assert.equal(result.status, "open", expiresAt);
  }
  await assert.rejects(
    resolveRequest(
      token,
      signal,
      reply(200, realOpen("2030-01-01 00:00:00+00")),
    ),
    RequestUnavailable,
  );
  await assert.rejects(
    resolveRequest(
      token,
      signal,
      reply(200, {
        ...realOpen("2030-01-01T00:00:00+00:00"),
        owner: "someone",
      }),
    ),
    RequestUnavailable,
  );
  // no second definition of the response or of the token shape lives in the page's modules
  for (const file of [
    "public-request.ts",
    "public-return.ts",
    "public-page.tsx",
  ]) {
    const source = readFileSync(
      "src/features/strategy-requests/" + file,
      "utf8",
    );
    assert.ok(
      !/z.(strictObject|discriminatedUnion)/.test(source),
      file + " defines no schema",
    );
    assert.ok(
      !/requestTokenPattern|\[A-Za-z0-9_-\]\{32\}/.test(source),
      file + " has no token pattern of its own",
    );
  }
});

test("requester command validation is unchanged: a command still takes a UTC instant", () => {
  const preview = {
    kind: "create",
    requestId: "01990000-0000-7000-8000-000000000001",
    source: "cloud",
    disclosure: { stellar: true, rarity: true, points: true },
    expiresInDays: 30,
  };
  assert.equal(previewSchema.safeParse(preview).success, true);
  const command = (expiresAt: string) => ({
    generation: "01990000-0000-7000-8000-000000000002",
    commandId: "01990000-0000-7000-8000-000000000003",
    operation: {
      kind: "create",
      requestId: "01990000-0000-7000-8000-000000000001",
      metadata: { title: "T", description: "D" },
      disclosure: { stellar: true, rarity: true, points: true },
      snapshot: {
        version: 1,
        disclosure: { stellar: true, rarity: true, points: true },
        forms: [],
      },
      expiresAt,
      review: "1." + "a".repeat(64),
      linkNamespace: "01990000-0000-7000-8000-000000000004",
    },
  });
  assert.equal(
    strategyCommandSchema.safeParse(command("2030-01-01T00:00:00.000Z"))
      .success,
    true,
  );
  assert.equal(
    strategyCommandSchema.safeParse(command("2030-01-01T00:00:00.789012+00:00"))
      .success,
    false,
  );
});

/* ------------------------------------------------------------------ document boundaries */

test("nothing navigates into or out of /r on the client, so its policy never leaks or is skipped", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  const sources = files("src").filter((f) => /\.(tsx?|mjs)$/.test(f));
  // Entering: only a full navigation (window.location) may target the request page.
  for (const file of sources) {
    const source = readFileSync(file, "utf8");
    assert.ok(
      !/(router|navigate)\.(push|replace)\(\s*[`"']\/r(?![a-z0-9-])/.test(
        source,
      ),
      `${file} client-navigates into /r`,
    );
    assert.ok(
      !/<Link\b[^>]*href=\{?[`"']\/r(?![a-z0-9-])/.test(source),
      `${file} links to /r with next/link`,
    );
  }
  // Leaving: the page uses no next/link and no client router at all.
  const page = readFileSync(
    "src/features/strategy-requests/public-page.tsx",
    "utf8",
  );
  assert.ok(!/from "next\/link"|from "next\/navigation"|useRouter/.test(page));
  assert.match(page, /function HardLink/);
  // The one place that sends a visitor back to the page after signing in is a full navigation.
  const account = readFileSync("src/features/account/account.tsx", "utf8");
  assert.match(
    account,
    /window\.location\.replace\(requestLinkFor\(requesting\)\)/,
  );
  assert.ok(!/router\.(push|replace)\(requestLinkFor/.test(account));
});

test("players are removed when the document is hidden and when it is restored from the back/forward cache", () => {
  const page = readFileSync(
    "src/features/strategy-requests/public-page.tsx",
    "utf8",
  );
  assert.match(page, /addEventListener\("pagehide"/);
  assert.match(page, /addEventListener\("pageshow"/);
  assert.match(page, /event\.persisted/);
  assert.match(page, /key=\{`\$\{playerEpoch\}-\$\{index\}`\}/);
});

test("the instrumentation hook decides zod's mode before any schema exists, and retires a stale return marker", () => {
  const hook = readFileSync("src/instrumentation-client.ts", "utf8");
  const marker = readFileSync(
    "src/features/strategy-requests/session-marker.ts",
    "utf8",
  );
  // Only zod and the dependency-free marker module are imported: nothing that builds a schema runs first.
  const imports = [...hook.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(imports, [
    "zod",
    "./features/strategy-requests/session-marker",
  ]);
  assert.ok(!/^import /m.test(marker), "the marker module has no imports");
  // Every document carries the policy, so every document turns the compiler off.
  assert.match(hook, /^config\(\{ jitless: true \}\);$/m);
  assert.match(hook, /get\("auth"\) !== "complete"/);
  assert.match(hook, /clearRequestReturn\(sessionStore\(\)\)/);
});

test("searching the shared collection needs every word and never hides the count", () => {
  const tile = (name: string, detail: string) =>
    ({
      formId: name + detail,
      known: true,
      name,
      detail,
      portrait: null,
      awakening: "",
      rarity: "",
      points: "",
      label: "",
    }) as never;
  const tiles = [
    tile("Iphi", "Fire Style"),
    tile("Iphi", "Another Style"),
    tile("Aisha", "Alter"),
  ];
  assert.equal(filterTiles(tiles, "").length, 3);
  assert.equal(filterTiles(tiles, "  ").length, 3);
  assert.equal(filterTiles(tiles, "iphi").length, 2);
  assert.equal(filterTiles(tiles, "IPHI another").length, 1);
  assert.equal(filterTiles(tiles, "alter iphi").length, 0);
});
