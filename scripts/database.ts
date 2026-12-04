import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { openDatabase } from "../src/server/db/connection.ts";

const action = process.argv[2];
if (action !== "migrate" && action !== "seed")
  throw new Error("Choose migrate or seed.");
try {
  const connection = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
  try {
    if (action === "migrate") {
      await migrate(connection.db, {
        migrationsFolder: "drizzle",
        migrationsSchema: "edenforge_migrations",
      });
      console.log("Migrations applied.");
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
