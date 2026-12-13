// Usage: node tests/browser/run-policy-pages.mjs [port] [--no-build] [--label=after] [--observe]
// Builds the app with synthetic Managed Auth values (so the account dialog renders; the browser harness answers
// /api/auth/* itself), serves it on a local port this process owns, and runs tests/browser/policy-pages.mjs.
// Run it only in a dedicated worktree: `next build` replaces `.next`. The harness script is resolved next to this
// file and the app from the current directory, so an earlier commit can be observed from its own worktree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { portInUse, startNext, waitFor } from "./ui-lab-generated.mjs";

const root = process.cwd();
const port = process.argv.find((a) => /^\d{4,5}$/.test(a)) ?? "3472";
assert.ok(!(await portInUse(port)), `port ${port} is already in use`);
const origin = `http://127.0.0.1:${port}`;
const env = {
  EDENFORGE_REQUEST_CSP: "report-only",
  EDENFORGE_CONTACT_EMAIL: "",
  NEON_AUTH_BASE_URL: "https://a0-synthetic.neon.tech",
  NEON_AUTH_COOKIE_SECRET: "a0-synthetic-cookie-secret-0123456789abcdef",
  NEON_AUTH_APP_ORIGIN: origin,
};
if (!process.argv.includes("--no-build")) {
  const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
    stdio: "inherit",
    cwd: root,
    env: { ...process.env, ...env },
  });
  assert.equal(build.status, 0, "next build failed");
}
const server = startNext(root, "start", port, env);
let status = 1;
try {
  assert.ok(await waitFor(`${origin}/privacy`), "next start did not become ready");
  status = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./policy-pages.mjs", import.meta.url)), origin, ...process.argv.filter((a) => a.startsWith("--label=") || a === "--observe")],
    { stdio: "inherit", cwd: root },
  ).status;
} finally {
  server.stop();
}
process.exit(status ?? 1);
