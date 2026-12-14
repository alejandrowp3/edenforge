// Preloaded by tests/local/run.mjs (`node --import`). Test runs only: nothing in the application imports this.
import { registerHooks } from "node:module";
import { hosts } from "./env.mjs";

for (const [key, value] of Object.entries(process.env))
  if (/DATABASE_URL$/.test(key) && value) {
    const { hostname } = new URL(value);
    if (hostname !== hosts.direct && hostname !== hosts.pooled)
      throw new Error(`${key} is not the local placeholder; refusing to run.`);
  }

// Fail closed: if a process of a test run loads the real Neon driver after all (a bundled server, for instance), its
// connection stops here instead of leaving the machine.
globalThis.WebSocket = class extends globalThis.WebSocket {
  constructor(address, protocols) {
    if (new URL(address).hostname.endsWith(".neon.tech"))
      throw new Error("Local tests never open a socket to neon.tech.");
    super(address, protocols);
  }
};
globalThis.edenforgeLocalDriver = true;

const driver = new URL("./driver.mjs", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "@neondatabase/serverless"
      ? { url: driver, format: "module", shortCircuit: true }
      : next(specifier, context),
});
