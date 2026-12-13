import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";

import { hasSharingRecovery } from "../src/server/db/sharing-recovery.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";
import { takedownStrategyRequest } from "../src/server/strategy-requests/takedown.ts";
import { parseTakedownTarget } from "../src/server/strategy-requests/takedown-target.ts";
import { revokeSharedLink } from "../src/server/sharing/operator-revoke.ts";
import {
  parseRevokeTarget,
  revokeRecord,
} from "../src/server/sharing/revoke-target.ts";

const action = process.argv[2];
if (
  action !== "migrate" &&
  action !== "seed" &&
  action !== "purge-account" &&
  action !== "takedown-request" &&
  action !== "revoke-link"
)
  throw new Error(
    "Choose migrate, seed, purge-account, takedown-request or revoke-link.",
  );
// takedown-request <request-id> <close|delete> <direct-host> <database>:
// validated before any connection, so a typo never reaches the database.
const takedown =
  action === "takedown-request"
    ? parseTakedownTarget(process.argv[3], process.argv[4])
    : null;
// revoke-link <collection|team> <share-id | report-reference> <direct-host> <database>:
// also validated before any connection. It accepts no token and no link.
const revoke =
  action === "revoke-link"
    ? parseRevokeTarget(process.argv[3], process.argv[4])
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
    } else if (revoke) {
      const database = new URL(
        process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
      );
      if (
        process.argv[5] !== database.hostname ||
        process.argv[6] !== decodeURIComponent(database.pathname.slice(1))
      )
        throw new Error("Supply the direct host and database name.");
      const result = await revokeSharedLink(connection.db, revoke);
      // One fixed line for the operations record: no token, digest, account id or content.
      console.log(revokeRecord(revoke.feature, result, new Date()));
      if (result.outcome === "not-found") {
        console.error(
          "No such link. Nothing was revoked. A pruned or purged link and a mistyped reference look the same.",
        );
        process.exitCode = 1;
      } else
        console.log(
          "Revocation is irreversible. Add this line and the reason to the operations record, then take a checkpoint: a restore from an earlier cut brings the link back until this command is run again.",
        );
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
    action === "revoke-link" &&
    [
      "link-changed",
      "revoke-unavailable",
      "revoke-incomplete",
      "unsupported-isolation",
      "Supply the direct host and database name.",
    ].includes(message)
  )
    console.error(`Link revocation refused: ${message}`);
  else if (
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
