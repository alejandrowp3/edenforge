// Usage: node tests/browser/run-strategy-public-seam.mjs [port]
// Exercises the RenderBuilder seam of the public request page (P6) with an isolated test renderer. Like the UI lab it
// writes a generated, git-ignored, development-only route (src/app/ui-lab/public-seam), starts `next dev` on a local
// port this process owns, runs tests/browser/strategy-public-seam.mjs, and deletes only what it generated. Run it only in
// a dedicated worktree (see docs/strategy-requests-ui-foundation.md).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { cleanup, generate, paths, portInUse, startNext, waitFor } from "./ui-lab-generated.mjs";

const root = process.cwd();
const port = process.argv[2] ?? "3414";
assert.match(port, /^\d{4,5}$/, "port");
assert.ok(!(await portInUse(port)), `port ${port} is already in use; the runner never reuses or stops a server it did not start`);

let server;
let status = 1;
const finish = () => {
  server?.stop();
  cleanup(root, "public-seam");
};
process.on("SIGINT", () => {
  finish();
  process.exit(130);
});
try {
  generate(root, "public-seam");
  server = startNext(root, "dev", port, { EDENFORGE_UI_LAB: "1", NEXT_TELEMETRY_DISABLED: "1" });
  const origin = `http://127.0.0.1:${port}`;
  assert.ok(await waitFor(`${origin}/ui-lab/public-seam`), "next dev did not become ready");
  status = spawnSync(process.execPath, ["tests/browser/strategy-public-seam.mjs", origin], { stdio: "inherit", cwd: root }).status ?? 1;
} finally {
  finish();
}
assert.ok(!fs.existsSync(paths(root, "public-seam").dir), "generated route was not removed");
console.log("generated route removed");
process.exit(status);
