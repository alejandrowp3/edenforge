import "server-only";
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { z } from "zod";

type DatabaseVariable =
  | "EDENFORGE_DATABASE_URL"
  | "EDENFORGE_MIGRATION_DATABASE_URL"
  | "EDENFORGE_ADMIN_DATABASE_URL"
  | "EDENFORGE_TEST_DATABASE_URL"
  | "EDENFORGE_TEST_MIGRATION_DATABASE_URL"
  | "EDENFORGE_TEST_ADMIN_DATABASE_URL";

export function openDatabase(
  variable: DatabaseVariable,
  max = 1,
  onQuery?: () => void,
  onConnect?: () => void,
) {
  const parsed = z
    .url({ protocol: /^postgres(?:ql)?$/ })
    .safeParse(process.env[variable]);
  if (!parsed.success)
    throw new Error(`Configure ${variable} with a PostgreSQL URL.`);

  const url = new URL(parsed.data);
  const migrating = variable.includes("MIGRATION");
  // Each pooled variable accepts exactly its own role, so neither login can stand in for the other.
  const role = variable.includes("ADMIN")
    ? "edenforge_admin"
    : "edenforge_runtime";
  if (
    url.searchParams.get("sslmode") !== "require" ||
    !url.hostname.endsWith(".neon.tech") ||
    url.hostname.includes("-pooler.") !== !migrating ||
    (!migrating && decodeURIComponent(url.username) !== role)
  ) {
    throw new Error(
      `Check the Neon ${migrating ? "direct migration" : `pooled ${role}`} URL in ${variable}.`,
    );
  }

  const pool = new Pool({
    connectionString: url.toString(),
    max,
    connectionTimeoutMillis: 15000,
  });
  // Idle connections may be closed by Neon. Query failures still reject to the caller.
  pool.on("error", () => {});
  if (onConnect) pool.once("connect", onConnect);
  return {
    db: drizzle(pool, { logger: onQuery ? { logQuery: onQuery } : false }),
    close: () => pool.end(),
  };
}
