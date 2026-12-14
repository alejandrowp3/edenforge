import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";

import { hasSharingRecovery } from "../src/server/db/sharing-recovery.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";
import { takedownStrategyRequest } from "../src/server/strategy-requests/takedown.ts";
import { parseTakedownTarget } from "../src/server/strategy-requests/takedown-target.ts";
import { createInterface } from "node:readline";
import {
  inspectSharedLink,
  revokeSharedLink,
} from "../src/server/sharing/operator-revoke.ts";
import { findStrategyRequest } from "../src/server/strategy-requests/find-request.ts";
import {
  grantAdministrator,
  listAdministrators,
  parseAdminCommand,
  revokeAdministrator,
  type AdminCommand,
} from "../src/server/admin/grants.ts";
import {
  confirmsTarget,
  findRecord,
  parseRequestReference,
  parseRevokeTarget,
  revokePrompt,
  revokeRecord,
  type RevokeTarget,
} from "../src/server/sharing/revoke-target.ts";

const action = process.argv[2];
if (
  action !== "migrate" &&
  action !== "seed" &&
  action !== "purge-account" &&
  action !== "takedown-request" &&
  action !== "revoke-link" &&
  action !== "find-request" &&
  action !== "admin"
)
  throw new Error(
    "Choose migrate, seed, purge-account, takedown-request, revoke-link, find-request or admin.",
  );
// admin <grant|revoke> <account-id> <direct-host> <database>
// admin list <direct-host> <database>
// The only way an administrator is created or removed. Validated before any connection.
let admin: AdminCommand | null = null;
try {
  if (action === "admin") admin = parseAdminCommand(process.argv.slice(3));
} catch (error) {
  console.error(
    `Administrator command refused: ${error instanceof Error ? error.message : "invalid-arguments"}`,
  );
  process.exit(1);
}
// takedown-request <request-id> <close|delete> <direct-host> <database>:
// validated before any connection, so a typo never reaches the database.
const takedown =
  action === "takedown-request"
    ? parseTakedownTarget(process.argv[3], process.argv[4])
    : null;
// Exit codes of the two R9 operator commands (docs/cloud-release.md): 0 done, 1 refused or failed,
// 2 not found, 3 cancelled at the confirmation.
const exit = { refused: 1, notFound: 2, cancelled: 3 } as const;
// revoke-link <collection|team> <share-id | report-reference> <direct-host> <database>
// find-request <report-reference> <direct-host> <database>
// Both are validated before any connection and accept no token and no link. A refusal never repeats the
// argument; it cannot remove one already recorded by the shell.
let revoke: RevokeTarget | null = null;
let find: string | null = null;
try {
  if (action === "revoke-link")
    revoke = parseRevokeTarget(process.argv[3], process.argv[4]);
  if (action === "find-request") find = parseRequestReference(process.argv[3]);
} catch (error) {
  console.error(
    `${action === "find-request" ? "Request lookup" : "Link revocation"} refused: ${error instanceof Error ? error.message : "invalid-argument"}`,
  );
  process.exit(exit.refused);
}
/** The direct host and database the operator named must be the ones the connection would reach. */
function confirmDatabase(host: unknown, name: unknown) {
  const database = new URL(process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "");
  if (
    host !== database.hostname ||
    name !== decodeURIComponent(database.pathname.slice(1))
  )
    throw new Error("Supply the direct host and database name.");
}
/** One line of operator input, or null at end of input. No transaction or lock is held while waiting. */
async function readAnswer(prompt: string): Promise<string | null> {
  process.stderr.write(prompt);
  const lines = createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of lines) return line;
    return null;
  } finally {
    lines.close();
  }
}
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
      confirmDatabase(process.argv[5], process.argv[6]);
      // Step 1: identify the link. The READ ONLY transaction has ended before the operator is asked.
      const inspected = await inspectSharedLink(connection.db, revoke);
      if (!inspected) {
        // stdout carries only the record line; explanations go to stderr.
        console.log(
          revokeRecord(revoke.feature, { outcome: "not-found" }, new Date()),
        );
        console.error(
          "No such link. Nothing was changed. A pruned link, a purged account's link and a mistyped id or reference look the same; this is not evidence that no such link ever existed.",
        );
        process.exitCode = exit.notFound;
      } else if (inspected.summary.state === "revoked") {
        console.log(
          revokeRecord(
            revoke.feature,
            {
              outcome: "already-revoked",
              shareId: inspected.summary.shareId,
              revokedAt: inspected.summary.revokedAt!,
              accountMark: inspected.summary.accountMark,
            },
            new Date(),
          ),
        );
        console.error("Already revoked. Nothing was changed.");
      } else {
        // Step 2: the operator confirms by typing the share id shown.
        const answer = await readAnswer(
          revokePrompt(revoke.feature, inspected.summary),
        );
        process.stderr.write("\n");
        if (!confirmsTarget(answer, inspected.summary)) {
          console.error("Cancelled. Nothing was changed.");
          process.exitCode = exit.cancelled;
        } else {
          // Step 3: revalidate the same link under the purge's locks and revoke it.
          const result = await revokeSharedLink(connection.db, inspected);
          console.log(revokeRecord(revoke.feature, result, new Date()));
          console.error(
            "Add this line and the reason to the private operations record, then take a checkpoint: a restore from an earlier cut brings the link back until this command is run again from that record.",
          );
        }
      }
    } else if (admin) {
      confirmDatabase(admin.host, admin.database);
      if (admin.action === "list") {
        const rows = await listAdministrators(connection.db);
        console.log(
          rows.length
            ? rows
                .map(
                  (row) =>
                    `${row.account} granted ${row.grantedAt}${row.revokedAt ? ` revoked ${row.revokedAt}` : ""}`,
                )
                .join("\n")
            : "No administrators.",
        );
      } else if (admin.action === "grant")
        console.log(
          `Administrator grant: ${await grantAdministrator(connection.db, admin.account)}.`,
        );
      else
        console.log(
          `Administrator revoke: ${await revokeAdministrator(connection.db, admin.account)}.`,
        );
    } else if (find) {
      confirmDatabase(process.argv[4], process.argv[5]);
      const result = await findStrategyRequest(connection.db, find);
      console.log(findRecord(result, new Date()));
      if (result.outcome === "not-found") {
        console.error(
          "No request has this reference. A deleted request, a replaced link and a mistyped reference look the same.",
        );
        process.exitCode = exit.notFound;
      } else
        console.error(
          "Nothing was changed. A takedown is a separate decision: pnpm db:takedown-request.",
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
    action === "find-request" &&
    [
      "find-unavailable",
      "invalid-reference",
      "Supply the direct host and database name.",
    ].includes(message)
  )
    console.error(`Request lookup refused: ${message}`);
  else if (
    action === "admin" &&
    ["account-deleted", "Supply the direct host and database name."].includes(
      message,
    )
  )
    console.error(`Administrator command refused: ${message}`);
  else if (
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
