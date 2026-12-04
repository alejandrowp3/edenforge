// Usage: node tests/browser/run.mjs <script> <origin>
// Example: node tests/browser/run.mjs reviewed-revisions http://localhost:3231
// The app at <origin> must be built with development Auth (see docs/cloud-release.md).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";

const states = {
  "reviewed-revisions": "A",
  "pending-cloud": "B",
  "progression-and-privacy": "A",
  "account-transition": "account-A",
};
const [script, origin] = process.argv.slice(2);
assert.ok(script in states && origin, "Usage: run.mjs <script> <origin>");
assert.ok(
  ["localhost", "127.0.0.1"].includes(new URL(origin).hostname),
  "Only local origins are allowed.",
);
const session = `edenforge-${script}-${process.pid}`;
const pw = (...args) =>
  spawnSync("playwright-cli", [`-s=${session}`, ...args], {
    encoding: "utf8",
    shell: true,
  });
mkdirSync(".playwright-cli", { recursive: true });
let result;
try {
  pw("open", origin);
  assert.equal(
    pw("state-load", `.playwright-cli/remediation-${states[script]}.json`).status,
    0,
    "Run prepare-sessions.mjs first.",
  );
  pw("goto", origin);
  result = pw("run-code", `--filename=tests/browser/${script}.js`);
  console.log(result.stdout.split("### Ran")[0].trim());
} finally {
  pw("close"); // closes only the session this runner opened
}
process.exit(/### Error/.test(result?.stdout ?? "") ? 1 : 0);
