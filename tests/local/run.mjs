// Runs each database suite on a fresh PostgreSQL 17, migrated and seeded.
//
// - In GitHub Actions (the default): `--server=<port> <suite>` uses the job's own throwaway PostgreSQL service.
// - On a machine with Docker (optional): `pnpm test:local [suite...]` starts and removes its own containers;
//   `--keep` leaves the last database running for inspection.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { localEnv } from "./env.mjs";
import { command, isLocalDocker, runSuites } from "./runner.mjs";

// Suites verified on a disposable database. Add a family only once all of its assertions pass unchanged.
const verified = JSON.parse(readFileSync(new URL("./suites.json", import.meta.url), "utf8")).map(
  (name) => `tests/${name}.integration.ts`,
);
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const named = args.filter((a) => !a.startsWith("--"));
const suites = named.length ? named : verified;
const server = Number(args.find((a) => a.startsWith("--server="))?.split("=")[1] ?? 0);
// A given server is only fresh for one suite, and only a CI job's service is known to be disposable.
if (server && (process.env.GITHUB_ACTIONS !== "true" || suites.length !== 1))
  throw new Error("--server is for a GitHub Actions job running one suite on its own PostgreSQL service.");
const compose = fileURLToPath(new URL("./compose.yaml", import.meta.url));
const register = new URL("./register.mjs", import.meta.url).href;
const init = fileURLToPath(new URL("./init.sql", import.meta.url));
const project = `edenforge-test-${randomBytes(4).toString("hex")}`;
const remove = `docker compose -p ${project} -f "${compose}" down --volumes`;

// The terminal delivers Ctrl+C to the running command too. The runner only has to survive it, start nothing else and
// tear down. It kills nothing itself: on Windows, killing `docker` leaves its Compose plugin working.
const interrupt = new AbortController();
for (const name of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(name, () => interrupt.abort());
const signal = interrupt.signal;

const docker = (rest, options) => command("docker", ["compose", "-p", project, "-f", compose, ...rest], options);
/** psql as the superuser: on the CI service directly, or inside this run's container. */
const psql = (rest) =>
  server
    ? command("psql", ["-h", "127.0.0.1", "-p", String(server), "-U", "postgres", "-v", "ON_ERROR_STOP=1", ...rest], {
        env: { ...process.env, PGPASSWORD: "local-only" },
      })
    : docker(["exec", "-T", "postgres", "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", ...rest]);
// NODE_OPTIONS rather than an argument, so that CLIs a suite starts itself load the local driver too.
const node = (env, ...rest) =>
  command(process.execPath, ["--conditions=react-server", ...rest], {
    env: { ...env, NODE_OPTIONS: `--import=${register}` },
  });

// Both ways of choosing an engine must be local: DOCKER_HOST and the current context.
if (!server) {
  const context = await command("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], {
    capture: true,
  });
  for (const host of [process.env.DOCKER_HOST, context.trim()])
    if (host && !isLocalDocker(host)) throw new Error(`Docker points at ${host}, not this machine; refusing to run.`);
}

let env;
const result = await runSuites(suites, {
  signal,
  keepLast: keep,
  async setup() {
    let port = server;
    if (server) await psql(["-q", "-f", init]); // Compose runs this file itself when the container starts.
    else {
      await docker(["up", "--detach", "--wait"]);
      signal.throwIfAborted();
      const address = await docker(["port", "postgres", "5432"], { capture: true });
      port = Number(address.trim().split(":").at(-1));
    }
    env = localEnv(process.env, port);
    const owner = { ...env, EDENFORGE_MIGRATION_DATABASE_URL: env.EDENFORGE_TEST_MIGRATION_DATABASE_URL };
    for (const action of ["migrate", "seed"]) {
      signal.throwIfAborted();
      await node(owner, "scripts/database.ts", action);
    }
    // The migrations create the runtime and admin roles without a password; the operator sets them, as on Neon.
    for (const role of ["edenforge_runtime", "edenforge_admin"])
      await psql(["-q", "-c", `ALTER ROLE ${role} PASSWORD 'local-only'`]);
  },
  async test(suite) {
    console.log(`\n== ${suite} ==`);
    await node(env, "--test", suite);
  },
  // Removes this run's project only. A CI service is discarded with its job.
  teardown: () => (server ? undefined : docker(["down", "--volumes", "--remove-orphans"])),
});

if (keep && !server) console.log(`\nLast database kept. Remove it with: ${remove}`);
if (!result.cleanedUp) console.error(`\nThis run may have left containers behind. Remove them with: ${remove}`);
console.log(
  `\n${result.passed.length} of ${suites.length} suites passed${result.failed.length ? ": failed " + result.failed.join(", ") : ""}${signal.aborted ? " (interrupted)" : ""}`,
);
process.exitCode = result.ok ? 0 : signal.aborted ? 130 : 1;
