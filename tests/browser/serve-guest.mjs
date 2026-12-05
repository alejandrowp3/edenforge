// Usage: node tests/browser/serve-guest.mjs <port>   (stop: node tests/browser/serve-guest.mjs stop)
// Starts `next start` for the Guest Mode browser checks and records only its own process ID in
// .playwright-cli/guest-server.pid. `stop` ends exactly that process tree and nothing else.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const pidFile = ".playwright-cli/guest-server.pid";
if (process.argv[2] === "stop") {
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, "utf8"));
    if (process.platform === "win32")
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"]);
    else
      try {
        process.kill(pid);
      } catch {
        /* already stopped */
      }
    rmSync(pidFile, { force: true });
  }
  process.exit(0);
}
const port = Number(process.argv[2]);
assert.ok(port > 1023 && port < 65536, "Usage: serve-guest.mjs <port> | stop");
assert.ok(!existsSync(pidFile), "A guest server from this worktree is recorded; run `stop` first.");
mkdirSync(".playwright-cli", { recursive: true });
const child = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
  { stdio: "inherit" },
);
writeFileSync(pidFile, String(child.pid));
child.on("exit", (code) => {
  rmSync(pidFile, { force: true });
  process.exit(code ?? 0);
});
