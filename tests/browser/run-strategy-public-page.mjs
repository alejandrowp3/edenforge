// Usage: node tests/browser/run-strategy-public-page.mjs [port] [--engines=chromium,firefox,webkit] [--skip-enforce]
// Builds the app twice (CSP report-only, then enforced), serves each build on a local port this process owns, and runs
// tests/browser/strategy-public-page.mjs against the real /r route. Run it only in a dedicated worktree: `next build`
// replaces `.next`. Nothing is generated into src/, so no fixture route can exist in the build.
//
// The synthetic Managed Auth values below only make the account provider render; no request ever reaches Neon Auth
// because the browser harness answers /api/auth/* itself.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { portInUse, startNext, waitFor } from "./ui-lab-generated.mjs";

const root = process.cwd();
const port = process.argv.find((a) => /^\d{4,5}$/.test(a)) ?? "3471";
const engines = (process.argv.find((a) => a.startsWith("--engines="))?.split("=")[1] ?? "chromium").split(",");
const skipEnforce = process.argv.includes("--skip-enforce");
// Reuse the build already in .next (it must be the report-only build); saves minutes when only the engine changes.
const noBuild = process.argv.includes("--no-build");
assert.ok(!(await portInUse(port)), `port ${port} is already in use; the runner never reuses or stops a server it did not start`);

const origin = `http://127.0.0.1:${port}`;
const env = (mode) => ({
  EDENFORGE_REQUEST_CSP: mode,
  NEON_AUTH_BASE_URL: "https://p6-synthetic.neon.tech",
  NEON_AUTH_COOKIE_SECRET: "p6-synthetic-cookie-secret-0123456789abcdef",
  NEON_AUTH_APP_ORIGIN: origin,
});

let server;
let status = 0;
const stop = () => server?.stop();
process.on("SIGINT", () => {
  stop();
  process.exit(130);
});
try {
  for (const mode of skipEnforce ? ["report-only"] : ["report-only", "enforce"]) {
    console.log(`\n== CSP ${mode}: build ==`);
    assert.equal(spawnSync(process.execPath, ["scripts/assert-no-ui-lab.mjs"], { stdio: "inherit", cwd: root }).status, 0);
    if (!noBuild) {
      const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
        stdio: "inherit",
        cwd: root,
        env: { ...process.env, ...env(mode) },
      });
      assert.equal(build.status, 0, "next build failed");
    }
    server = startNext(root, "start", port, env(mode));
    assert.ok(await waitFor(`${origin}/r`), "next start did not become ready");
    // Every engine on the report-only build; the enforced build is the Chromium proof of the same flows.
    for (const engine of mode === "report-only" ? engines : ["chromium"]) {
      console.log(`\n== CSP ${mode}: ${engine} ==`);
      // The parts do not depend on each other: two browsers at a time, each part's report printed whole.
      const parts = (process.argv.find((a) => a.startsWith("--parts="))?.slice(8) ?? "matrix,content,account,documents,guests").split(",");
      const lane = async () => {
        for (let part; (part = parts.shift()); ) {
          const run = spawn(
            process.execPath,
            ["tests/browser/strategy-public-page.mjs", origin, `--engine=${engine}`, `--csp=${mode}`, `--part=${part}`],
            { cwd: root },
          );
          let report = "";
          run.stdout.on("data", (chunk) => (report += chunk));
          run.stderr.on("data", (chunk) => (report += chunk));
          const code = await new Promise((resolve) => run.on("close", resolve));
          console.log(`-- ${part}\n${report.trim()}`);
          if (code !== 0) status = 1;
        }
      };
      await Promise.all([lane(), lane()]);
    }
    stop();
    server = undefined;
    await new Promise((r) => setTimeout(r, 1500));
  }
} finally {
  stop();
}
process.exit(status);
