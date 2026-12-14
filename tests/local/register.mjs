// Preloaded by tests/local/run.mjs (`node --import`). Test runs only: nothing in the application imports this.
import { registerHooks } from "node:module";
import { hosts, isDatabaseDriver } from "./env.mjs";

for (const [key, value] of Object.entries(process.env))
  if (/DATABASE_URL$/.test(key) && value) {
    const { hostname } = new URL(value);
    if (hostname !== hosts.direct && hostname !== hosts.pooled)
      throw new Error(`${key} is not the local placeholder; refusing to run.`);
  }

// Fail closed: if a process of a test run loads the real Neon driver after all, it ends here, before anything leaves the
// machine. It ends rather than throws, because the application turns a database error into a 503, which some
// assertions expect and would then accept.
globalThis.WebSocket = class extends globalThis.WebSocket {
  constructor(address, protocols) {
    if (new URL(address).hostname.endsWith(".neon.tech")) {
      process.stderr.write("Local tests never open a socket to neon.tech: the stand-in driver was not used.\n");
      process.exit(70);
    }
    super(address, protocols);
  }
};
globalThis.edenforgeLocalDriver = true;

const driver = new URL("./driver.mjs", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    isDatabaseDriver(specifier)
      ? { url: driver, format: "module", shortCircuit: true }
      : next(specifier, context),
});
