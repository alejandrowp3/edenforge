// Usage: node tests/browser/run-requester-lab.mjs [port] [check script] [...script args]
// The check script defaults to tests/browser/requester-lab.mjs. tests/browser/requester-capture.mjs <label> takes the
// before/after comparison set into .playwright-cli/<label>/ instead.
// Run it only in a dedicated worktree (see docs/strategy-requests-ui-foundation.md): it writes a generated route into
// the git-ignored src/app/ui-lab/requester and starts `next dev`, which refuses a second dev server in the same
// directory. Cleanup removes only the files it generated and stops only the server it started.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { portInUse, startNext, waitFor } from "./ui-lab-generated.mjs";
import { cleanup, generate, paths } from "./ui-lab-requester.mjs";

const root = process.cwd();
const port = process.argv[2] ?? "3413";
assert.match(port, /^\d{4,5}$/, "port");
const script = process.argv[3] ?? "tests/browser/requester-lab.mjs";
const scriptArgs = process.argv.slice(4);
assert.match(script, /^tests\/browser\/requester-[a-z]+\.mjs$/, "check script");
assert.ok(
  !(await portInUse(port)),
  `port ${port} is already in use; the runner never reuses or stops a server it did not start`,
);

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
  assert.ok(
    await waitFor(`${origin}/ui-lab/requester?scenario=workspace`),
    "next dev did not become ready",
  );
  status =
    spawnSync(
      process.execPath,
      [script, origin, ...scriptArgs],
      { stdio: "inherit", cwd: root },
    ).status ?? 1;
} finally {
  finish();
}
assert.ok(
  !fs.existsSync(paths(root).files[0]),
  "generated route was not removed",
);
console.log("generated route removed");
process.exit(status);
