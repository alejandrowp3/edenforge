// Stands in for @neondatabase/serverless in local test runs: the standard `pg` pool, pointed at 127.0.0.1. It refuses
// every address except the local placeholder, so a test run cannot reach a real database even by mistake.
import pg from "pg";
import { hosts, port } from "./env.mjs";

function local(connectionString) {
  const target = new URL(connectionString);
  if (target.hostname !== hosts.direct && target.hostname !== hosts.pooled)
    throw new Error("Local tests only connect to the local placeholder host.");
  target.hostname = "127.0.0.1";
  target.port = String(port);
  target.search = "";
  return target.href;
}

export class Pool extends pg.Pool {
  constructor({ connectionString, ...options } = {}) {
    super({ ...options, connectionString: local(connectionString ?? "") });
  }
}
export const types = pg.types;
export const neonConfig = {};
export function neon() {
  throw new Error("The Neon HTTP driver is not available in local tests.");
}
