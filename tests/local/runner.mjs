// The parts of the local runner that decide pass or fail, kept apart so they can be tested without Docker.
import { spawn } from "node:child_process";

/**
 * Resolves with captured output only on exit status 0. A spawn error, a signal or any other status rejects.
 * @param {string} file
 * @param {string[]} args
 * @param {import("node:child_process").SpawnOptions & { capture?: boolean }} [options]
 * @returns {Promise<string>}
 */
export function command(file, args, { capture = false, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const name = [file, ...args].join(" ");
    let output = "";
    const child = spawn(file, args, {
      stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
      ...options,
    });
    child.stdout?.on("data", (chunk) => (output += chunk));
    child.once("error", (error) => reject(new Error(`${name}: ${error.message}`)));
    child.once("close", (code, signal) =>
      code === 0
        ? resolve(output)
        : reject(new Error(`${name}: ${signal ? `terminated by ${signal}` : `exit status ${code}`}`)),
    );
  });
}

/** Only a Docker engine on this machine: a named pipe or a Unix socket, never TCP or SSH. */
export const isLocalDocker = (host) => /^(npipe:\/\/\/\/\.\/pipe\/|unix:\/\/\/)/.test(host);

/**
 * Sets up, tests and tears down one suite at a time. `ok` requires every requested suite to have passed, every
 * teardown to have succeeded and no interruption. A setup or suite failure never skips the teardown.
 */
export async function runSuites(suites, { setup, test, teardown, keepLast = false, signal, log = console.error }) {
  const passed = [];
  const failed = [];
  let cleanedUp = true;
  for (const [index, suite] of suites.entries()) {
    if (signal?.aborted) break;
    try {
      await setup();
      signal?.throwIfAborted();
      await test(suite);
      passed.push(suite);
    } catch (error) {
      failed.push(suite);
      log(`${suite}: ${error.message}`);
    } finally {
      if (!(keepLast && index === suites.length - 1 && !signal?.aborted))
        try {
          await teardown();
        } catch (error) {
          cleanedUp = false;
          log(`Cleanup failed: ${error.message}`);
        }
    }
    // Without a successful teardown the next suite would not get a fresh database.
    if (!cleanedUp) break;
  }
  const ok = suites.length > 0 && passed.length === suites.length && cleanedUp && !signal?.aborted;
  return { ok, passed, failed, cleanedUp };
}
