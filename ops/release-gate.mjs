#!/usr/bin/env node
// Production release gate. Read-only: it prints names and statuses, never values.
//
//   node ops/release-gate.mjs pre  <candidate-deployment-id> [live-deployment-id]
//   node ops/release-gate.mjs post [origin]
//   node ops/release-gate.mjs self-test
//
// "pre" runs before `vercel promote`, "post" after it (see docs/production-release.md).
// It needs the Vercel CLI, signed in, from a checkout linked to the project.
//
// The deployment API lists variable names but not their values, so the values that matter are checked
// by their effect on the candidate itself, reached through `vercel curl` (which handles deployment
// protection): an enforced CSP and the Strategy Requests routes enabled.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const PRODUCTION_ORIGIN = "https://edenforge.vercel.app";
const FLAG = "EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT";
const CSP_MODE = "EDENFORGE_REQUEST_CSP";
const PATHS = {
  home: "/",
  strategyApi: "/api/strategy-requests",
  collectionApi: "/api/collection",
  admin: "/admin",
  catalog: "/data/characters.v1.json",
};

export function parseResponse(text) {
  const start = text.search(/^HTTP\/\S+ \d{3}/m);
  if (start < 0) return { status: 0, headers: {} };
  const lines = text.slice(start).split(/\r?\n/);
  const status = Number(lines[0].split(" ")[1]);
  const headers = {};
  for (const line of lines.slice(1)) {
    if (line === "") break;
    const i = line.indexOf(":");
    if (i > 0)
      headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { status, headers };
}

// What a healthy Production response looks like. The expected values are written here, not copied
// from an earlier deployment.
export function evaluate(r) {
  const out = [];
  const check = (name, ok, detail = "") => out.push({ name, ok, detail });
  const csp = r.home.headers["content-security-policy"] ?? "";
  check("home answers 200", r.home.status === 200, String(r.home.status));
  check(
    "CSP is enforced",
    csp !== "",
    csp ? "" : "no content-security-policy header",
  );
  check(
    "CSP is not report-only",
    !r.home.headers["content-security-policy-report-only"],
  );
  check("CSP restricts default-src to self", /default-src 'self'/.test(csp));
  check("CSP forbids framing", /frame-ancestors 'none'/.test(csp));
  check("CSP has no unsafe-eval", !/unsafe-eval/.test(csp));
  check(
    "Strategy Requests API answers 401 signed out, not 503",
    r.strategyApi.status === 401,
    String(r.strategyApi.status),
  );
  check(
    "collection API answers 401 signed out",
    r.collectionApi.status === 401,
    String(r.collectionApi.status),
  );
  const adminCache = r.admin.headers["cache-control"] ?? "";
  check(
    "/admin answers 404 with no-store",
    r.admin.status === 404 && /no-store/.test(adminCache),
    `${r.admin.status} ${adminCache}`,
  );
  check(
    "catalog answers 200",
    r.catalog.status === 200,
    String(r.catalog.status),
  );
  return out;
}

const vercel = (args) => {
  const run = spawnSync("vercel", args, {
    encoding: "utf8",
    shell: process.platform === "win32",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.status !== 0)
    throw new Error(`vercel ${args[0]} failed (exit ${run.status})`);
  return run.stdout;
};

const deployment = (id) => {
  if (!/^dpl_[A-Za-z0-9]+$/.test(id ?? ""))
    throw new Error("expected a deployment id such as dpl_xxxxxxxx");
  return JSON.parse(vercel(["api", `/v13/deployments/${id}`, "--raw"]));
};

const names = (list) =>
  (Array.isArray(list) ? list : Object.entries(list ?? {}))
    .map((e) =>
      typeof e === "string"
        ? e.split("=")[0]
        : Array.isArray(e)
          ? e[0]
          : (e.key ?? e.name),
    )
    .filter((n) => n && !/^(VERCEL_|TURBO_|NX_)/.test(n))
    .sort();

const viaFetch = (origin) => async (path) => {
  const res = await fetch(origin + path, {
    redirect: "manual",
    cache: "no-store",
  });
  return {
    status: res.status,
    headers: Object.fromEntries(
      [...res.headers].map(([k, v]) => [k.toLowerCase(), v]),
    ),
  };
};

const viaVercelCurl = (url) => async (path) =>
  parseResponse(vercel(["curl", path, "--deployment", url, "--", "-s", "-i"]));

const probeAll = async (probe) => {
  const r = {};
  for (const [key, path] of Object.entries(PATHS)) r[key] = await probe(path);
  return r;
};

export function selfTest() {
  const good = {
    home: {
      status: 200,
      headers: {
        "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
      },
    },
    strategyApi: { status: 401, headers: {} },
    collectionApi: { status: 401, headers: {} },
    admin: {
      status: 404,
      headers: { "cache-control": "private, no-cache, no-store" },
    },
    catalog: { status: 200, headers: {} },
  };
  const bad = (patch) => structuredClone({ ...good, ...patch });
  const reportOnly = bad({
    home: {
      status: 200,
      headers: {
        "content-security-policy-report-only":
          "default-src 'self'; frame-ancestors 'none'",
      },
    },
  });
  const cases = [
    ["a healthy response passes", good, true],
    ["report-only CSP fails", reportOnly, false],
    [
      "Strategy Requests disabled (503) fails",
      bad({ strategyApi: { status: 503, headers: {} } }),
      false,
    ],
    [
      "a public collection API fails",
      bad({ collectionApi: { status: 200, headers: {} } }),
      false,
    ],
    [
      "an exposed /admin fails",
      bad({ admin: { status: 200, headers: {} } }),
      false,
    ],
    [
      "unsafe-eval in the CSP fails",
      bad({
        home: {
          status: 200,
          headers: {
            "content-security-policy":
              "default-src 'self'; frame-ancestors 'none'; script-src 'unsafe-eval'",
          },
        },
      }),
      false,
    ],
  ];
  let failures = 0;
  for (const [name, input, expected] of cases) {
    const passed = evaluate(input).every((c) => c.ok);
    const ok = passed === expected;
    if (!ok) failures += 1;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  }
  const sample = parseResponse(
    "HTTP/2 404\r\ncache-control: private, no-store\r\ncontent-type: text/html\r\n\r\n<html>",
  );
  const parsed =
    sample.status === 404 &&
    sample.headers["cache-control"] === "private, no-store";
  if (!parsed) failures += 1;
  console.log(`${parsed ? "PASS" : "FAIL"}  response parsing`);
  return failures === 0;
}

const report = (results) => {
  for (const r of results)
    console.log(
      `${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  [${r.detail}]` : ""}`,
    );
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    failed ? `\nGATE FAILED (${failed}). Do not promote.` : "\nGATE PASSED.",
  );
  return failed === 0;
};

async function main() {
  const [mode, a, b] = process.argv.slice(2);
  if (mode === "self-test") process.exit(selfTest() ? 0 : 1);
  const results = [];
  const check = (name, ok, detail = "") => results.push({ name, ok, detail });
  if (mode === "pre") {
    const cand = deployment(a);
    check(
      "candidate is a Production deployment",
      cand.target === "production",
      String(cand.target),
    );
    check(
      "candidate is READY",
      cand.readyState === "READY",
      String(cand.readyState),
    );
    const runtime = names(cand.env);
    const build = names(cand.build?.env);
    check(`${FLAG} is set at runtime`, runtime.includes(FLAG));
    check(`${FLAG} is set at build`, build.includes(FLAG));
    check(`${CSP_MODE} is set at build`, build.includes(CSP_MODE));
    if (b) {
      const live = deployment(b);
      const missingRuntime = names(live.env).filter(
        (n) => !runtime.includes(n),
      );
      const missingBuild = names(live.build?.env).filter(
        (n) => !build.includes(n),
      );
      check(
        "no runtime variable of the live deployment is missing",
        missingRuntime.length === 0,
        missingRuntime.join(", "),
      );
      check(
        "no build variable of the live deployment is missing",
        missingBuild.length === 0,
        missingBuild.join(", "),
      );
    }
    const host = String(cand.url ?? "");
    if (!/^[a-z0-9-]+\.vercel\.app$/.test(host))
      throw new Error("the candidate has no vercel.app address");
    results.push(...evaluate(await probeAll(viaVercelCurl(`https://${host}`))));
  } else if (mode === "post") {
    const origin = a ?? PRODUCTION_ORIGIN;
    if (!/^https:\/\/[^/\s]+$/.test(origin))
      throw new Error(
        "expected an origin such as https://edenforge.vercel.app",
      );
    results.push(...evaluate(await probeAll(viaFetch(origin))));
  } else {
    throw new Error(
      "usage: pre <candidate-deployment-id> [live-deployment-id] | post [origin] | self-test",
    );
  }
  process.exit(report(results) ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
