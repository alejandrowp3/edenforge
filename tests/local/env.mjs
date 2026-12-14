// The only addresses a local run knows. `local-test.neon.tech` is a placeholder that satisfies the application's
// unchanged connection checks (Neon host, pooled runtime, direct migration); only tests/local/driver.mjs can reach
// it, and it goes to 127.0.0.1. Without that driver the name resolves to nothing.
export const hosts = {
  direct: "db.local-test.neon.tech",
  pooled: "db-pooler.local-test.neon.tech",
};
// The driver by its own name, or under the hashed alias Turbopack gives a server-external package in `next dev`.
export const isDatabaseDriver = (specifier) => /^@neondatabase\/serverless(-[0-9a-f]{16})?$/.test(specifier);

// The port is the one Docker assigned to this run's container, and travels in the URL.
export const url = (user, host, port, database) =>
  `postgresql://${user}:local-only@${host}:${port}/${database}?sslmode=require`;

/** Everything that could point a test somewhere real is removed, then replaced with local values. */
export function localEnv(base, port) {
  const env = Object.fromEntries(
    Object.entries(base).filter(
      ([key]) => !/^(EDENFORGE_|NEON_|NEXT_PUBLIC_|DATABASE_|POSTGRES|PG|VERCEL)/i.test(key),
    ),
  );
  return {
    ...env,
    EDENFORGE_TEST_DATABASE_URL: url("edenforge_runtime", hosts.pooled, port, "edenforge_test"),
    EDENFORGE_TEST_MIGRATION_DATABASE_URL: url("neondb_owner", hosts.direct, port, "edenforge_test"),
    EDENFORGE_TEST_ADMIN_DATABASE_URL: url("edenforge_admin", hosts.pooled, port, "edenforge_test"),
    EDENFORGE_RECOVERY_TEST_DATABASE_URL: url("neondb_owner", hosts.direct, port, "edenforge_recovery"),
    EDENFORGE_RECOVERY_TEST_CONFIRM: "disposable",
    // Explicit opt-in for the harnesses that otherwise accept only EdenForge-QA (scripts/disposable-qa).
    EDENFORGE_TEST_TARGET: "disposable-postgres",
    // cloud-teams.integration.ts names the compute it may write to; locally that is the placeholder's first label.
    EDENFORGE_P2_DISPOSABLE_COMPUTE: "db",
    NEON_AUTH_COOKIE_SECRET: "local-test-only-signing-secret-0123456789",
  };
}
