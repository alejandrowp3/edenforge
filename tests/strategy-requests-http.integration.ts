import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import test from "node:test";
import config from "../next.config.ts";
import {
  maxResolveRequestBytes,
  maxStrategyRequestBytes,
  readRequestToken,
  strategyRequestUrl,
} from "../src/features/strategy-requests/api.ts";
import { maxContributorRequestBytes } from "../src/features/strategy-requests/contributor-api.ts";
import { maxReviewRequestBytes } from "../src/features/strategy-requests/review-api.ts";
import { maxGuestRequestBytes } from "../src/features/strategy-requests/guest-api.ts";

const privacy = (response: Response) => ({
  store: response.headers.get("Cache-Control"),
  referrer: response.headers.get("Referrer-Policy"),
  robots: response.headers.get("X-Robots-Tag"),
});
const expected = {
  store: "private, no-store",
  referrer: "no-referrer",
  robots: "noindex, nofollow",
};

/**
 * A port nothing else holds: other sessions on this machine have development
 * servers of their own, and none of them are disturbed.
 */
async function freePort() {
  for (let candidate = 3800 + Math.floor(Math.random() * 400); ; candidate++) {
    const free = await new Promise<boolean>((done) => {
      const probe = createServer();
      probe.once("error", () => done(false));
      probe.listen(candidate, "127.0.0.1", () => probe.close(() => done(true)));
    });
    if (free) return candidate;
  }
}

/** A development server of this worktree, on a port of its own. */
async function server(flag: string | undefined, port: number) {
  const child = spawn(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      stdio: "ignore",
      shell: process.platform === "win32",
      env: {
        ...process.env,
        EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT: flag,
        NEXT_TELEMETRY_DISABLED: "1",
      } as NodeJS.ProcessEnv,
    },
  );
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (Date.now() > deadline)
      throw new Error("the development server stalled");
    try {
      const response = await fetch(origin + "/api/strategy-requests/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: "{}",
      });
      if (response.status === 404 || response.status === 503) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  return {
    origin,
    post: (body: unknown, path = "/api/strategy-requests") =>
      fetch(origin + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(body),
      }),
    get: (path: string) =>
      fetch(origin + path, { headers: { Origin: origin } }),
    // The shell wrapper on Windows is not the server, so the whole tree goes,
    // and the next test waits for the port rather than racing it.
    stop: async () => {
      if (process.platform === "win32" && child.pid)
        spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
        });
      else child.kill();
      if (child.exitCode === null)
        await new Promise((done) => child.once("exit", done));
    },
  };
}

test("the requester API is dark by default and reveals nothing before a session", async (t) => {
  const app = await server(undefined, await freePort());
  t.after(app.stop);
  for (const response of [
    await app.get("/api/strategy-requests"),
    await app.post({ action: "preview" }),
    await app.get("/api/strategy-requests/" + randomUUID()),
    await app.post({ token: "a".repeat(32) }, "/api/strategy-requests/resolve"),
  ]) {
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: "strategy-requests-unavailable",
    });
    assert.deepEqual(privacy(response), expected);
  }
  // The data is untouched: nothing was read, written or even connected to.
  t.diagnostic(
    "E: with the flag off every requester route is unavailable, with the same refusal a fenced or unactivated installation gives",
  );
});

test("the requester API bounds and refuses before a session exists", async (t) => {
  const app = await server("1", await freePort());
  t.after(app.stop);

  for (const body of [
    { action: "unknown" },
    { action: "preview" },
    { action: "command", command: { operation: { kind: "create" } } },
    { action: "link" },
    { action: "preview", preview: { kind: "create", extra: true } },
  ]) {
    const response = await app.post(body);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid-request" });
    assert.deepEqual(privacy(response), expected);
  }
  // A body past the ceiling is refused without being buffered, and one that is
  // not JSON is not read at all.
  const oversized = await app.post({
    action: "preview",
    filler: "x".repeat(maxStrategyRequestBytes),
  });
  assert.equal(oversized.status, 400);
  assert.deepEqual(await oversized.json(), { error: "invalid-request" });
  assert.equal(
    (
      await fetch(app.origin + "/api/strategy-requests", {
        method: "POST",
        headers: { "Content-Type": "text/plain", Origin: app.origin },
        body: "{}",
      })
    ).status,
    400,
  );
  // The resolver's own ceiling is far smaller.
  const longToken = await app.post(
    { token: "a".repeat(maxResolveRequestBytes) },
    "/api/strategy-requests/resolve",
  );
  assert.equal(longToken.status, 404);
  t.diagnostic(
    "D: strict parsing and the payload ceiling refuse before a session, a key or a connection is touched",
  );

  // Every shape of unavailable link is one identical 404.
  const unavailable = { error: "request-unavailable" };
  for (const body of [
    {},
    { token: "" },
    { token: "not a token" },
    { token: "a".repeat(31) },
    { token: "a/b", extra: 1 },
  ]) {
    const response = await app.post(body, "/api/strategy-requests/resolve");
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), unavailable);
    assert.deepEqual(privacy(response), expected);
  }
  assert.equal(maxResolveRequestBytes, 1024);

  let limited: Response | null = null;
  for (let attempt = 0; attempt < 200 && !limited; attempt++) {
    const response = await app.post(
      { token: "" },
      "/api/strategy-requests/resolve",
    );
    if (response.status === 429) limited = response;
  }
  assert.ok(limited, "the resolver is rate limited");
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.deepEqual(await limited.json(), { error: "rate-limited" });
  assert.deepEqual(privacy(limited), expected);

  // The request page itself carries the shared privacy headers.
  const page = await fetch(app.origin + "/r");
  assert.equal(page.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(page.headers.get("X-Robots-Tag"), "noindex, nofollow");
  t.diagnostic(
    "D: the public resolver takes the token in the body, answers every unavailable cause identically, is rate limited per instance, and /r carries the no-referrer and noindex headers",
  );
});

test("the guest routes are dark by default, and bounded before a connection exists", async (t) => {
  const paths = [
    "/api/strategy-requests/guest",
    "/api/strategy-requests/guest/teams",
  ];
  const secret = "A".repeat(32);
  const dark = await server(undefined, await freePort());
  try {
    for (const path of paths) {
      const response = await dark.post({ secret }, path);
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        error: "strategy-requests-unavailable",
      });
      assert.deepEqual(privacy(response), expected);
    }
  } finally {
    await dark.stop();
  }
  const app = await server("1", await freePort());
  t.after(app.stop);
  for (const path of paths)
    for (const body of [
      {},
      { secret: "short" },
      { secret, extra: true },
      { secret, command: { operation: { kind: "submit" } } },
      { secret, filler: "x".repeat(maxGuestRequestBytes) },
    ]) {
      const response = await app.post(body, path);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: "invalid-request" });
      assert.deepEqual(privacy(response), expected);
    }
  // Another site's page cannot act for a guest any more than for an account.
  const foreign = await fetch(app.origin + paths[1], {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://elsewhere.example",
    },
    body: JSON.stringify({ secret }),
  });
  assert.equal(foreign.status, 403);
  let limited: Response | null = null;
  for (let attempt = 0; attempt < 100 && !limited; attempt++) {
    const response = await app.post({}, paths[0]);
    if (response.status === 429) limited = response;
  }
  assert.ok(limited, "sending without an account is rate limited");
  assert.equal(limited.headers.get("Retry-After"), "60");
  t.diagnostic(
    "0017: sending and reading a team without an account answer as every other route does before a key or a connection is touched, only to this site's own pages, and at a limited rate",
  );
});

test("a share link keeps its token out of every path, query string and log", async () => {
  const token = "x".repeat(32);
  const url = strategyRequestUrl("https://edenforge.example", token);
  assert.equal(url, "https://edenforge.example/r#r=" + token);
  assert.equal(new URL(url).search, "");
  assert.equal(new URL(url).pathname, "/r");
  assert.equal(readRequestToken(new URL(url).hash), token);
  assert.equal(readRequestToken("#r=short"), null);
  assert.equal(readRequestToken("#" + token), null);
  // A value that is not a token never reaches a URL at all.
  assert.throws(() => strategyRequestUrl("https://edenforge.example", "short"));

  const headers = await config.headers!();
  assert.deepEqual(headers.find((entry) => entry.source === "/r")?.headers, [
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "X-Robots-Tag", value: "noindex, nofollow" },
  ]);
});

test("the contributor and review routes are dark by default", async (t) => {
  const app = await server(undefined, await freePort());
  t.after(app.stop);
  const id = randomUUID();
  for (const response of [
    await app.get("/api/strategy-requests/contributions"),
    await app.post(
      { action: "command" },
      "/api/strategy-requests/contributions",
    ),
    await app.get(`/api/strategy-requests/${id}/proposals`),
    await app.get(`/api/strategy-requests/${id}/contributors`),
    await app.get(`/api/strategy-requests/contributions/${id}`),
    await app.post(
      { action: "command" },
      `/api/strategy-requests/${id}/moderation`,
    ),
  ]) {
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: "strategy-requests-unavailable",
    });
    assert.deepEqual(privacy(response), expected);
  }
  t.diagnostic(
    "E: with the flag off the contributor and review routes answer exactly as the requester routes do, with no database contact",
  );
});

test("the contributor and review routes bound and refuse before a session exists", async (t) => {
  const app = await server("1", await freePort());
  t.after(app.stop);
  const id = randomUUID();

  // Without a session every protected route is the same 401, on every method.
  for (const response of [
    await app.get("/api/strategy-requests/contributions"),
    await app.get(`/api/strategy-requests/${id}/proposals`),
    await app.get(`/api/strategy-requests/${id}/contributors`),
    await app.get(`/api/strategy-requests/contributions/${id}`),
  ]) {
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "session-expired" });
    assert.deepEqual(privacy(response), expected);
  }

  // A malformed path is an unavailable request, never a parse failure.
  for (const path of [
    "/api/strategy-requests/not-a-uuid/proposals",
    "/api/strategy-requests/not-a-uuid/contributors",
  ]) {
    const response = await app.get(path);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "request-unavailable" });
  }
  // The resume read names a proposal, so a malformed one is simply not found.
  {
    const response = await app.get(
      "/api/strategy-requests/contributions/not-a-uuid",
    );
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "not-found" });
    assert.deepEqual(privacy(response), expected);
  }

  // A malformed query is refused before the session is read.
  for (const path of [
    `/api/strategy-requests/${id}/proposals?filter=everything`,
    `/api/strategy-requests/${id}/proposals?before=nonsense`,
    "/api/strategy-requests/contributions?before=nonsense",
  ]) {
    const response = await app.get(path);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid-request" });
  }

  for (const body of [
    { action: "unknown" },
    { action: "command" },
    { action: "command", command: { generation: randomUUID() } },
    {
      action: "command",
      command: {
        generation: randomUUID(),
        commandId: randomUUID(),
        operation: { kind: "submit" },
      },
    },
  ]) {
    const response = await app.post(
      body,
      "/api/strategy-requests/contributions",
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid-request" });
    assert.deepEqual(privacy(response), expected);
  }

  // A body past the contributor ceiling is refused without being buffered.
  const oversized = await app.post(
    { action: "command", filler: "x".repeat(maxContributorRequestBytes) },
    "/api/strategy-requests/contributions",
  );
  assert.equal(oversized.status, 400);
  assert.deepEqual(await oversized.json(), { error: "invalid-request" });

  // Moderation carries identifiers only, so its ceiling is far smaller, and a
  // command naming another request than the path is refused outright.
  const moderation = `/api/strategy-requests/${id}/moderation`;
  const tooLarge = await app.post(
    { action: "command", filler: "x".repeat(maxReviewRequestBytes) },
    moderation,
  );
  assert.equal(tooLarge.status, 400);
  const crossed = await app.post(
    {
      action: "command",
      command: {
        generation: randomUUID(),
        commandId: "01930000-0000-7000-8000-000000000001",
        operation: {
          kind: "seen",
          requestId: "01930000-0000-7000-8000-000000000002",
          proposalId: "01930000-0000-7000-8000-000000000003",
          revision: 1,
        },
      },
    },
    moderation,
  );
  assert.equal(crossed.status, 400);
  assert.deepEqual(await crossed.json(), { error: "invalid-request" });
  assert.ok(maxReviewRequestBytes < maxContributorRequestBytes);
  t.diagnostic(
    "E: strict typed schemas, the two bounded bodies, the request/path agreement check and the privacy headers all answer before a session, a key or a connection is touched",
  );
});
