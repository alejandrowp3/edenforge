// `pnpm test:local [suite...]`: each suite gets a fresh local PostgreSQL 17, migrated and seeded, and the container
// is removed afterwards. Needs Docker. `--keep` leaves the last database running for inspection.
// Every run has its own Compose project and port, so runs do not touch each other.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { localEnv } from "./env.mjs";
import { command, isLocalDocker, runSuites } from "./runner.mjs";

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
const project = `edenforge-test-${randomBytes(4).toString("hex")}`;
const remove = `docker compose -p ${project} -f "${compose}" down --volumes`;

// The terminal delivers Ctrl+C to the running command too. The runner only has to survive it, start nothing else and
// tear down. It kills nothing itself: on Windows, killing `docker` leaves its Compose plugin working.
const interrupt = new AbortController();
for (const name of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(name, () => interrupt.abort());
const signal = interrupt.signal;

const docker = (rest, options) => command("docker", ["compose", "-p", project, "-f", compose, ...rest], options);
// NODE_OPTIONS rather than an argument, so that CLIs a suite starts itself load the local driver too.
const node = (env, ...rest) =>
  command(process.execPath, ["--conditions=react-server", ...rest], {
    env: { ...env, NODE_OPTIONS: `--import=${register}` },
  });

// Both ways of choosing an engine must be local: DOCKER_HOST and the current context.
const context = await command("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], {
  capture: true,
});
for (const host of [process.env.DOCKER_HOST, context.trim()])
  if (host && !isLocalDocker(host)) throw new Error(`Docker points at ${host}, not this machine; refusing to run.`);

let env;
const result = await runSuites(suites, {
  signal,
  keepLast: keep,
  async setup() {
    await docker(["up", "--detach", "--wait"]);
    signal.throwIfAborted();
    const address = await docker(["port", "postgres", "5432"], { capture: true });
    env = localEnv(process.env, Number(address.trim().split(":").at(-1)));
    const owner = { ...env, EDENFORGE_MIGRATION_DATABASE_URL: env.EDENFORGE_TEST_MIGRATION_DATABASE_URL };
    for (const action of ["migrate", "seed"]) {
      signal.throwIfAborted();
      await node(owner, "scripts/database.ts", action);
    }
    // The migration creates the runtime role without a password; the operator sets one, as on Neon.
    await docker(
      ["exec", "-T", "postgres", "psql", "-q", "-U", "postgres", "-c", "ALTER ROLE edenforge_runtime PASSWORD 'local-only'"],
    );
  },
  async test(suite) {
    console.log(`\n== ${suite} ==`);
    await node(env, "--test", suite);
  },
  // Removes this run's project only.
  teardown: () => docker(["down", "--volumes", "--remove-orphans"]),
});

if (keep) console.log(`\nLast database kept. Remove it with: ${remove}`);
if (!result.cleanedUp) console.error(`\nThis run may have left containers behind. Remove them with: ${remove}`);
console.log(
  `\n${result.passed.length} of ${suites.length} suites passed${result.failed.length ? ": failed " + result.failed.join(", ") : ""}${signal.aborted ? " (interrupted)" : ""}`,
);
process.exitCode = result.ok ? 0 : signal.aborted ? 130 : 1;
