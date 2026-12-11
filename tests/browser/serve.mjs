// Usage: node tests/browser/serve.mjs <port> [--build]
// Builds (optionally) and starts the candidate against development Auth and the
// edenforge_test database. Reads the git-ignored .env.*-development.local files.
// Auth variables are read at build time, so rebuild with --build after changing them.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const port = Number(process.argv[2]);
assert.ok(port > 1023 && port < 65536, "Usage: serve.mjs <port> [--build]");
const env = { ...process.env };
for (const file of [".env.auth-development.local", ".env.neon-development.local"])
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z_0-9]+)=(.*)$/);
    if (match) env[match[1]] = match[2].replace(/^"|"$/g, "");
  }
const database = new URL(env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank");
assert.equal(database.pathname, "/edenforge_test", "Use the test database only.");
env.EDENFORGE_DATABASE_URL = database.href;
// /teams is prerendered, so Cloud Teams (read at build time) must be on for the cloud-workspace suites.
env.EDENFORGE_CLOUD_TEAMS_DEVELOPMENT = "1";
env.NEON_AUTH_APP_ORIGIN = `http://localhost:${port}`;
const next = ["node_modules/next/dist/bin/next"];
if (process.argv.includes("--build")) {
  const built = spawnSync(process.execPath, [...next, "build"], { env, stdio: "inherit" });
  if (built.status) process.exit(built.status);
}
spawn(process.execPath, [...next, "start", "--hostname", "localhost", "--port", String(port)], {
  env,
  stdio: "inherit",
}).on("exit", (code) => process.exit(code ?? 0));
