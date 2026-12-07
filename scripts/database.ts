import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";

import { hasSharingRecovery } from "../src/server/db/sharing-recovery.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";

const action = process.argv[2];
if (action !== "migrate" && action !== "seed" && action !== "purge-account")
  throw new Error("Choose migrate, seed or purge-account.");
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
    } else {
      console.log(await seedCatalog(connection.db));
    }
  } finally {
    await connection.close();
  }
} catch {
  // Driver errors may include connection details or query parameters.
  console.error(
    `Database ${action} failed. Check the target, environment, and database permissions.`,
  );
  process.exitCode = 1;
}
