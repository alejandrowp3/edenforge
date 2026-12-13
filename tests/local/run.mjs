// `pnpm test:local [suite...]`: each suite gets a fresh local PostgreSQL 17, migrated and seeded, and the container
// is removed afterwards. Needs Docker. `--keep` leaves the last database running for inspection.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { localEnv } from "./env.mjs";

/** Suites verified on a local database. Add a family here only once all of its assertions pass unchanged. */
const verified = [
  "database",
  "account-deletion",
  "cloud-teams",
  "team-sharing-copy",
  "team-sharing-r1",
  "team-sharing-a2",
  "team-sharing-recovery-v3",
].map((name) => `tests/${name}.integration.ts`);
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const named = args.filter((a) => !a.startsWith("--"));
const suites = named.length ? named : verified;
const compose = fileURLToPath(new URL("./compose.yaml", import.meta.url));
const register = new URL("./register.mjs", import.meta.url).href;
const docker = (...rest) => {
  const done = spawnSync("docker", ["compose", "-f", compose, ...rest], { stdio: "inherit" });
  if (done.status) throw new Error(`docker compose ${rest[0]} failed`);
};
// NODE_OPTIONS rather than an argument, so that CLIs a suite starts itself load the local driver too.
const node = (env, ...rest) =>
  spawnSync(process.execPath, ["--conditions=react-server", ...rest], {
    stdio: "inherit",
    env: { ...env, NODE_OPTIONS: `--import=${register}` },
  }).status;

const env = localEnv();
const failed = [];
try {
  for (const suite of suites) {
    docker("down", "--volumes", "--remove-orphans");
    docker("up", "--detach", "--wait");
    const owner = { ...env, EDENFORGE_MIGRATION_DATABASE_URL: env.EDENFORGE_TEST_MIGRATION_DATABASE_URL };
    for (const action of ["migrate", "seed"])
      if (node(owner, "scripts/database.ts", action)) throw new Error(`${action} failed`);
    // The migration creates the runtime role without a password; the operator sets one, as on Neon.
    docker("exec", "-T", "postgres", "psql", "-q", "-U", "postgres", "-c", "ALTER ROLE edenforge_runtime PASSWORD 'local-only'");
    console.log(`\n== ${suite} ==`);
    if (node(env, "--test", suite)) failed.push(suite);
  }
} finally {
  if (!keep) docker("down", "--volumes", "--remove-orphans");
}
console.log(`\n${suites.length - failed.length} of ${suites.length} suites passed${failed.length ? ": failed " + failed.join(", ") : ""}`);
process.exit(failed.length ? 1 : 0);
