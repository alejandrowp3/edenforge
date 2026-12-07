// Usage: node tests/browser/serve-sharing.mjs <port> [--build | --dev]
//        node tests/browser/serve-sharing.mjs --drop <database-name>
// Serves the candidate with Team sharing and Cloud Teams switched on, against development Auth and a
// DISPOSABLE database created inside the Neon development project (never edenforge_test itself). The database
// is migrated with the reviewed drizzle migrations, seeded with the catalog, and dropped again when the server exits.
// Reads the git-ignored .env.*-development.local files. Auth variables are read at build time.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "@neondatabase/serverless";

const env = { ...process.env };
for (const file of [".env.auth-development.local", ".env.neon-development.local"])
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z_0-9]+)=(.*)$/);
    if (match) env[match[1]] = match[2].replace(/^"|"$/g, "");
  }
const owner = new URL(env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank");
const runtime = new URL(env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank");
assert.equal(owner.pathname, "/edenforge_test", "Use the development test project only.");
const withDatabase = (url, name) => {
  const copy = new URL(url);
  copy.pathname = "/" + name;
  return copy;
};
const admin = async (name, statement) => {
  const pool = new Pool({ connectionString: withDatabase(owner, name).href, max: 1 });
  try {
    return await pool.query(statement);
  } finally {
    await pool.end();
  }
};
const drop = (name) =>
  admin("edenforge_test", `drop database if exists "${name}" with (force)`);

if (process.argv[2] === "--drop") {
  const name = process.argv[3] ?? "";
  assert.match(name, /^edenforge_b_[a-f0-9]{12}$/, "Only disposable databases can be dropped.");
  await drop(name);
  console.log(`Dropped ${name}.`);
  process.exit(0);
}

const port = Number(process.argv[2]);
assert.ok(port > 1023 && port < 65536, "Usage: serve-sharing.mjs <port> [--build | --dev]");
const name = "edenforge_b_" + randomBytes(6).toString("hex");
await admin("edenforge_test", `create database "${name}"`);
console.log(`Created disposable database ${name}.`);
let stopping = false;
const finish = async (code) => {
  if (stopping) return;
  stopping = true;
  await drop(name).then(
    () => console.log(`Dropped ${name}.`),
    () => console.error(`Could not drop ${name}; run: node tests/browser/serve-sharing.mjs --drop ${name}`),
  );
  process.exit(code);
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void finish(0));

try {
  const tooling = { ...env, EDENFORGE_MIGRATION_DATABASE_URL: withDatabase(owner, name).href };
  for (const action of ["migrate", "seed"]) {
    const ran = spawnSync(
      process.execPath,
      ["--conditions=react-server", "scripts/database.ts", action],
      { env: tooling, stdio: "inherit" },
    );
    if (ran.status) throw new Error(`${action} failed`);
  }
  await admin(name, "update edenforge.cloud_team_control_backing set state='ready'");

  Object.assign(env, {
    EDENFORGE_DATABASE_URL: withDatabase(runtime, name).href,
    NEON_AUTH_APP_ORIGIN: `http://localhost:${port}`,
    EDENFORGE_CLOUD_TEAMS_DEVELOPMENT: "1",
    EDENFORGE_TEAM_SHARING_DEVELOPMENT: "1",
    EDENFORGE_TEAM_SHARE_KEYRING: JSON.stringify({
      current: 1,
      keys: { 1: randomBytes(32).toString("base64url") },
    }),
  });
  const next = ["node_modules/next/dist/bin/next"];
  const dev = process.argv.includes("--dev");
  if (process.argv.includes("--build")) {
    const built = spawnSync(process.execPath, [...next, "build"], { env, stdio: "inherit" });
    if (built.status) throw new Error("build failed");
  }
  spawn(
    process.execPath,
    [...next, dev ? "dev" : "start", "--hostname", "localhost", "--port", String(port)],
    { env, stdio: "inherit" },
  ).on("exit", (code) => void finish(code ?? 0));
} catch (error) {
  console.error(String(error?.message ?? error));
  await finish(1);
}
