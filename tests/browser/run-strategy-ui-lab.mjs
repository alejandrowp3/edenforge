// Usage: node tests/browser/run-strategy-ui-lab.mjs [port]
// Run it only in a dedicated worktree (see docs/strategy-requests-ui-foundation.md): it writes a generated route into
// the git-ignored src/app/ui-lab/strategy-requests and starts `next dev`, which refuses a second dev server in the same
// directory. Cleanup removes only the files it generated and stops only the server it started.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { cleanup, generate, paths, portInUse, startNext, waitFor } from "./ui-lab-generated.mjs";

const root = process.cwd();
const port = process.argv[2] ?? "3412";
assert.match(port, /^\d{4,5}$/, "port");
assert.ok(!(await portInUse(port)), `port ${port} is already in use; the runner never reuses or stops a server it did not start`);

let server;
let status = 1;
const finish = () => {
  server?.stop();
  cleanup(root);
};
process.on("SIGINT", () => {
  finish();
  process.exit(130);
});
try {
  generate(root);
  // EDENFORGE_UI_LAB=1 is the development-only switch the generated page requires.
  server = startNext(root, "dev", port, { EDENFORGE_UI_LAB: "1" });
  const origin = `http://127.0.0.1:${port}`;
  assert.ok(await waitFor(`${origin}/ui-lab/strategy-requests?scenario=none`), "next dev did not become ready");
  status = spawnSync(process.execPath, ["tests/browser/strategy-ui-lab.mjs", origin], { stdio: "inherit", cwd: root }).status ?? 1;
} finally {
  finish();
}
assert.ok(!fs.existsSync(paths(root).target), "generated route was not removed");
console.log("generated route removed");
process.exit(status);
