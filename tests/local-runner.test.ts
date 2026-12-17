import assert from "node:assert/strict";
import test from "node:test";
import { command, isLocalDocker, runSuites } from "./local/runner.mjs";
import { selectSuites } from "./local/select.mjs";
import { isDatabaseDriver } from "./local/env.mjs";

const node = (script: string) =>
  command(process.execPath, ["-e", script], { capture: true });

test("only exit status 0 counts as success", async () => {
  assert.equal(await node("process.stdout.write('done')"), "done");
  await assert.rejects(node("process.exit(3)"), /exit status 3/);
  await assert.rejects(command("edenforge-no-such-program", []), /ENOENT/);
  await assert.rejects(
    node("process.kill(process.pid, 'SIGKILL')"),
    /terminated by|exit status/,
  );
});

test("a run succeeds only when every suite, setup and cleanup succeeded", async () => {
  const run = async (
    fail: { setup?: string; test?: string; teardown?: string },
    interruptAt?: "setup" | "test",
  ) => {
    const interrupt = new AbortController();
    const calls: string[] = [];
    let suite = "";
    const step = (name: "setup" | "test" | "teardown") => {
      calls.push(`${name} ${suite}`);
      if (fail[name] === suite) throw new Error("synthetic");
    };
    const names = ["a", "b"];
    let next = 0;
    const result = await runSuites(names, {
      signal: interrupt.signal,
      log: () => {},
      setup: async () => {
        suite = names[next++];
        step("setup");
        if (interruptAt === "setup") interrupt.abort();
      },
      test: async () => {
        step("test");
        if (interruptAt === "test") interrupt.abort();
      },
      teardown: async () => step("teardown"),
    });
    return { ...result, calls };
  };
  assert.equal((await run({})).ok, true);
  for (const fail of [{ test: "a" }, { setup: "a" }]) {
    const result = await run(fail);
    assert.equal(result.ok, false);
    assert.deepEqual(result.failed, ["a"]);
    assert.ok(result.calls.includes("teardown a"));
  }
  const dirty = await run({ teardown: "a" });
  assert.equal(dirty.ok, false);
  assert.equal(dirty.cleanedUp, false);
  assert.ok(!dirty.calls.includes("setup b"));
  for (const [at, calls] of [
    ["setup", ["setup a", "teardown a"]],
    ["test", ["setup a", "test a", "teardown a"]],
  ] as const) {
    const stopped = await run({}, at);
    assert.equal(stopped.ok, false);
    assert.deepEqual(stopped.calls, calls);
  }
});

test("an existing server is accepted only in GitHub Actions", async () => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.GITHUB_ACTIONS;
  const run = command(
    process.execPath,
    ["tests/local/run.mjs", "--server=5432", "tests/database.integration.ts"],
    {
      capture: true,
      env,
    },
  );
  await assert.rejects(run, /exit status 1/);
});

test("only a Docker engine on this machine is accepted", () => {
  for (const host of [
    "npipe:////./pipe/dockerDesktopLinuxEngine",
    "unix:///var/run/docker.sock",
  ])
    assert.ok(isLocalDocker(host), host);
  for (const host of [
    "tcp://10.0.0.5:2375",
    "tcp://127.0.0.1:2375",
    "ssh://user@host",
    "npipe:////server/pipe/docker",
    "",
  ])
    assert.ok(!isLocalDocker(host), host);
});

test("suites are skipped only when nothing but other suites changed", () => {
  const all = ["database", "operator-revoke", "strategy-requests-p3"];
  const file = "tests/operator-revoke.integration.ts";
  assert.deepEqual(selectSuites([file, "README.md", ""], all), [
    "operator-revoke",
  ]);
  for (const changed of [
    [],
    [""],
    ["docs/a.md"],
    [file, "src/server/db/teams.ts"],
    ["tests/local/run.mjs"],
  ])
    assert.deepEqual(selectSuites(changed, all), all, changed.join());
});

test("the preload replaces the driver under any name and ends a process that would reach Neon", async () => {
  for (const name of [
    "@neondatabase/serverless",
    "@neondatabase/serverless-a6d2971554ad11ec",
  ])
    assert.ok(isDatabaseDriver(name), name);
  assert.ok(!isDatabaseDriver("@neondatabase/auth"));
  // Caught by the caller, as the application catches database errors: the process must still end.
  const run = command(
    process.execPath,
    [
      "--import=./tests/local/register.mjs",
      "-e",
      "try { new WebSocket('wss://db.local-test.neon.tech/v2') } catch {}",
    ],
    { capture: true },
  );
  await assert.rejects(run, /exit status 70/);
});
