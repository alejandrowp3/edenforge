// Usage: node tests/browser/run-strategy-contribution.mjs [port] [--no-build] [--script=tests/browser/<journey>.mjs]
// Builds the app (Strategy Requests development flag on, synthetic Managed Auth values), serves it on a local port this
// process owns and runs tests/browser/strategy-contribution-journey.mjs. Run it only in a dedicated worktree: `next build`
// replaces `.next`. No request reaches Neon Auth or a database: the browser harness answers /api/auth/* and the
// Strategy Requests routes the journeys use.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { portInUse, startNext, waitFor } from "./ui-lab-generated.mjs";

const root = process.cwd();
const port = process.argv.find((a) => /^\d{4,5}$/.test(a)) ?? "3477";
assert.ok(!(await portInUse(port)), `port ${port} is already in use; the runner never reuses or stops a server it did not start`);
const origin = `http://127.0.0.1:${port}`;
// The P9a review journey runs against the same build: --script=tests/browser/strategy-review-journey.mjs
// P9b: --script=tests/browser/strategy-save-journey.mjs
const script = process.argv.find((a) => a.startsWith("--script="))?.slice(9) ?? "tests/browser/strategy-contribution-journey.mjs";
assert.ok(/^tests\/browser\/strategy-[a-z-]+-journey\.mjs$/.test(script), "unknown journey script");
const env = {
  EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT: "1",
  NEON_AUTH_BASE_URL: "https://p7-synthetic.neon.tech",
  NEON_AUTH_COOKIE_SECRET: "p7-synthetic-cookie-secret-0123456789abcdef",
  NEON_AUTH_APP_ORIGIN: origin,
  NEXT_TELEMETRY_DISABLED: "1",
  // P9b Save to my teams needs Cloud teams switched on; the other journeys run with it off, as before.
  ...(script.endsWith("strategy-save-journey.mjs") ? { EDENFORGE_CLOUD_TEAMS_DEVELOPMENT: "1" } : {}),
};
let server;
let status = 1;
process.on("SIGINT", () => {
  server?.stop();
  process.exit(130);
});
try {
  assert.equal(spawnSync(process.execPath, ["scripts/assert-no-ui-lab.mjs"], { stdio: "inherit", cwd: root }).status, 0);
  if (!process.argv.includes("--no-build")) {
    const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "inherit", cwd: root, env: { ...process.env, ...env } });
    assert.equal(build.status, 0, "next build failed");
  }
  server = startNext(root, "start", port, env);
  assert.ok(await waitFor(`${origin}/r`), "next start did not become ready");
  status = spawnSync(process.execPath, [script, origin], { stdio: "inherit", cwd: root }).status ?? 1;
} finally {
  server?.stop();
}
process.exit(status);
