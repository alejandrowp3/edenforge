import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";

import { hasSharingRecovery } from "../src/server/db/sharing-recovery.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";
import { takedownStrategyRequest } from "../src/server/strategy-requests/takedown.ts";
import { parseTakedownTarget } from "../src/server/strategy-requests/takedown-target.ts";

const action = process.argv[2];
if (
  action !== "migrate" &&
  action !== "seed" &&
  action !== "purge-account" &&
  action !== "takedown-request"
)
  throw new Error("Choose migrate, seed, purge-account or takedown-request.");
// takedown-request <request-id> <close|delete> <direct-host> <database>:
// validated before any connection, so a typo never reaches the database.
const takedown =
  action === "takedown-request"
    ? parseTakedownTarget(process.argv[3], process.argv[4])
    : null;
try {
  const connection = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
  try {
    if (action === "migrate") {
      await migrate(connection.db, {
        migrationsFolder: "drizzle",
        migrationsSchema: "edenforge_migrations",
      });
      console.log("Migrations applied.");
    } else if (action === "purge-account") {
      const account = process.argv[3];
      const database = new URL(
        process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
      );
      if (
        !account ||
        process.argv[4] !== database.hostname ||
        process.argv[5] !== decodeURIComponent(database.pathname.slice(1))
      )
        throw new Error(
          "Supply the account ID, direct host and database name.",
        );
      if (await hasSharingRecovery(connection.db))
        await purgeTeamSharingAccount(connection.db, account);
      else await purgeAccount(connection.db, account);
      console.log(
        "Application data purged. Complete managed Auth deletion and verify the old session.",
      );
    } else if (takedown) {
      const database = new URL(
        process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
      );
      if (
        process.argv[5] !== database.hostname ||
        process.argv[6] !== decodeURIComponent(database.pathname.slice(1))
      )
        throw new Error("Supply the direct host and database name.");
      const outcome = await takedownStrategyRequest(
        connection.db,
        takedown.requestId,
        takedown.action,
      );
      // The id is the operator's own input; no request content is printed.
      console.log(`Strategy Request takedown: ${outcome}.`);
    } else {
      console.log(await seedCatalog(connection.db));
    }
  } finally {
    await connection.close();
  }
} catch (error) {
  // Driver errors may include connection details or query parameters. Only the
  // takedown's own fixed refusals are shown as they are.
  const message = error instanceof Error ? error.message : "";
  if (
    [
      "request-not-found",
      "request-changed",
      "takedown-unavailable",
      "takedown-incomplete",
      "unsupported-isolation",
      "Supply the direct host and database name.",
    ].includes(message)
  )
    console.error(`Strategy Request takedown refused: ${message}`);
  else
    console.error(
      `Database ${action} failed. Check the target, environment, and database permissions.`,
    );
  process.exitCode = 1;
}
