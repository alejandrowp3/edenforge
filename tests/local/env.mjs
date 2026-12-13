// The only addresses a local run knows. `local-test.neon.tech` is a placeholder that satisfies the application's
// unchanged connection checks (Neon host, pooled runtime, direct migration); only tests/local/driver.mjs can reach
// it, and it goes to 127.0.0.1. Without that driver the name resolves to nothing.
export const hosts = {
  direct: "db.local-test.neon.tech",
  pooled: "db-pooler.local-test.neon.tech",
};
export const port = 55432;
export const url = (user, host, database) =>
  `postgresql://${user}:local-only@${host}/${database}?sslmode=require`;

/** Everything that could point a test somewhere real is removed, then replaced with local values. */
export function localEnv(base = process.env) {
  const env = Object.fromEntries(
    Object.entries(base).filter(
      ([key]) => !/^(EDENFORGE_|NEON_|NEXT_PUBLIC_|DATABASE_|POSTGRES|PG|VERCEL)/i.test(key),
    ),
  );
  return {
    ...env,
    EDENFORGE_TEST_DATABASE_URL: url("edenforge_runtime", hosts.pooled, "edenforge_test"),
    EDENFORGE_TEST_MIGRATION_DATABASE_URL: url("neondb_owner", hosts.direct, "edenforge_test"),
    EDENFORGE_RECOVERY_TEST_DATABASE_URL: url("neondb_owner", hosts.direct, "edenforge_recovery"),
    EDENFORGE_RECOVERY_TEST_CONFIRM: "disposable",
    // cloud-teams.integration.ts names the compute it may write to; locally that is the placeholder's first label.
    EDENFORGE_P2_DISPOSABLE_COMPUTE: "db",
    NEON_AUTH_COOKIE_SECRET: "local-test-only-signing-secret-0123456789",
  };
}
