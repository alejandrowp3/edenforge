// Usage: node tests/browser/verify-ui-lab-production-gate.mjs [port]
// Proves the generated page refuses to serve in a production build even if the route is left on disk and the
// development switch is set. It bypasses the build guard on purpose (plain `next build`), runs `next start`,
// then removes the generated files and rebuilds nothing. Dedicated worktree only; it replaces .next.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { cleanup, generate, paths, portInUse, startNext, waitFor } from "./ui-lab-generated.mjs";

const root = process.cwd();
const port = process.argv[2] ?? "3413";
assert.ok(!(await portInUse(port)), `port ${port} is in use`);
const urls = [
  `http://127.0.0.1:${port}/ui-lab/strategy-requests?scenario=detailed`,
  `http://127.0.0.1:${port}/ui-lab/public-seam`,
];
let server;
const results = [];
try {
  generate(root);
  generate(root, "public-seam");
  const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: root, encoding: "utf8" });
  assert.equal(build.status, 0, `next build failed:\n${build.stdout.slice(-800)}`);
  for (const [label, env] of [
    ["flag unset", {}],
    ["flag set to 1", { EDENFORGE_UI_LAB: "1" }],
  ]) {
    server = startNext(root, "start", port, env);
    assert.ok(await waitFor(`http://127.0.0.1:${port}/s`), "next start did not become ready");
    for (const url of urls) {
      const status = (await fetch(url)).status;
      results.push(`${label} ${new URL(url).pathname}: ${status}`);
      assert.equal(status, 404, `production served ${url} with ${label}`);
    }
    server.stop();
    server = undefined;
    await new Promise((r) => setTimeout(r, 1500));
  }
} finally {
  server?.stop();
  cleanup(root, "public-seam");
  cleanup(root);
}
assert.ok(!fs.existsSync(paths(root).target), "generated route was not removed");
console.log(`production gate OK (${results.join("; ")}); generated route removed`);
