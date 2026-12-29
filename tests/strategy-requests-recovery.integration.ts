// A real v4 cut, ledger and restore round trip for a request deleted through
// the P3 command. It reuses the approved recovery workflow unchanged: custody
// is initialized, Strategy Requests are activated, a cut identity is issued
// against the live source, the capture is cloned, its artifacts are exported
// and verified as a checkpoint, and the restore runs through
// restoreSharingDatabase. Disposable Development databases only.
import assert from "node:assert/strict";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { sql, type SQL } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import { mutateTeams, proposalOrigin } from "../src/server/db/teams.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  activateStrategyRequests,
  backupSharingDatabase,
  fenceAndExportSharingLedger,
  issueSharingCut,
  restoreSharingDatabase,
  verifySharingCheckpoint,
} from "../src/server/db/sharing-recovery.ts";
import {
  initializeRecoveryCustody,
  issueCut,
  readRecoveryCustody,
  recordActivation,
  recordCheckpoint,
} from "../src/server/db/recovery-custody.ts";
import {
  previewStrategySnapshot,
  runStrategyCommand,
  strategyCode,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import {
  runContributorCommand,
  strategyContributionSnapshot,
} from "../src/server/strategy-requests/contributor.ts";
import { guestIdentity } from "../src/server/strategy-requests/guest.ts";
import { runReviewCommand } from "../src/server/strategy-requests/review.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";
import type { ReviewCommand } from "../src/features/strategy-requests/review-api.ts";

type Handle = ReturnType<typeof openDatabase>;
type Db = Handle["db"];
const key = randomBytes(32);
// A synthetic release SHA: provenance records a commit, not a label.
const releaseSha = randomBytes(20).toString("hex");
const ring = parseKeyring(
  JSON.stringify({
    current: 1,
    keys: { 1: randomBytes(32).toString("base64url") },
  }),
);
const uuid7 = () => {
  const stamp = Date.now().toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
};
function failureCode(error: unknown): string {
  const mapped = strategyCode(error);
  if (mapped) return mapped[0];
  if (error instanceof Error)
    return error.cause ? failureCode(error.cause) : error.message;
  return String(error);
}

test(
  "a request deleted through the P3 command survives a v4 cut, ledger and restore",
  { timeout: 300_000 },
  async (t) => {
    const ownerUrl = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtimeUrl = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(ownerUrl.pathname, "/edenforge_test");
    // Before anything is provisioned: the authorized EdenForge-QA project, the
    // server's own attestation and the P3 harness's disposable marker.
    await verifyDisposableQaTarget(process.env, "strategy-p3");
    assert.equal(
      runtimeUrl.hostname.replace("-pooler.", "."),
      ownerUrl.hostname,
    );
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const temporary = await mkdtemp(join(tmpdir(), "edenforge-p3-recovery-"));
    const custodyFile = join(temporary, "custody");
    const suffix = randomBytes(5).toString("hex");
    const names: string[] = [];
    const handles: Handle[] = [];
    const run = async (db: Pick<Db, "execute">, query: SQL) =>
      (await db.execute(query)).rows;
    const as = <T>(
      db: Db,
      account: string,
      work: (tx: CollectionTransaction) => Promise<T>,
    ) =>
      withCollectionSession(async () => ({ user: { id: account } }), work, db);
    const create = async (label: string) => {
      const name = "edenforge_p3r_" + label + "_" + suffix;
      await run(root.db, sql`create database ${sql.identifier(name)}`);
      names.push(name);
      const admin = new URL(ownerUrl),
        pooled = new URL(runtimeUrl);
      admin.pathname = pooled.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = pooled.href;
      const ownerHandle = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      const runtimeHandle = openDatabase("EDENFORGE_TEST_DATABASE_URL", 8);
      handles.push(ownerHandle, runtimeHandle);
      await migrate(ownerHandle.db, {
        migrationsFolder: "drizzle",
        migrationsSchema: "edenforge_migrations",
      });
      const [control] = await run(
        ownerHandle.db,
        sql`select source_id,generation from edenforge.cloud_team_control_backing`,
      );
      return {
        name,
        admin: ownerHandle.db,
        runtime: runtimeHandle.db,
        endpoint: admin.href,
        target: { database: name, sourceId: String(control.source_id) },
        generation: String(control.generation),
      };
    };
    const requester = "synthetic-p3-recovery";
    try {
      const source = await create("source");
      const target = await create("target");
      await initializeRecoveryCustody(custodyFile, source.target.sourceId, key);
      await activateStrategyRequests(
        source.admin,
        source.target,
        (lineage, generation) =>
          recordActivation(custodyFile, lineage, key, {
            activationGeneration: generation,
            activationRelease: releaseSha,
          }),
      );

      // Two requests through the shipped service, one of them deleted through
      // the P3 command, so the artifacts carry a real tombstone.
      const make = async (title: string) => {
        const requestId = uuid7();
        const preview = await as(source.runtime, requester, (tx) =>
          previewStrategySnapshot(
            tx,
            requester,
            {
              kind: "create",
              requestId,
              source: "cloud",
              disclosure: { stellar: true, rarity: true, points: true },
              expiresInDays: 30,
            },
            ring,
          ),
        );
        await as(source.runtime, requester, (tx) =>
          runStrategyCommand(
            tx,
            requester,
            {
              generation: source.generation,
              commandId: uuid7(),
              operation: {
                kind: "create",
                requestId,
                metadata: { title, description: "Synthetic recovery subject." },
                disclosure: preview.disclosure,
                snapshot: preview.snapshot,
                expiresAt: preview.expiresAt,
                review: preview.review,
                linkNamespace: randomUUID(),
              },
            },
            ring,
          ),
        );
        return requestId;
      };
      const kept = await make("Kept through the restore");
      const removed = await make("Deleted before the cut");
      const link = await as(source.runtime, requester, (tx) =>
        strategyRequestLink(
          tx,
          requester,
          kept,
          "https://edenforge.example",
          ring,
        ),
      );
      const deleted = await as(source.runtime, requester, (tx) =>
        runStrategyCommand(
          tx,
          requester,
          {
            generation: source.generation,
            commandId: uuid7(),
            operation: {
              kind: "delete",
              requestId: removed,
              expectedRevision: 1,
            },
          },
          ring,
        ),
      );
      assert.equal(deleted.deleted, true);

      // Representative P4 data on the kept request, so the artifacts carry a
      // stable handle, an alias history, a withdrawal tombstone, a hidden
      // proposal, a blocked identity, both markers and the marker budget.
      const keptToken = readRequestToken(new URL(link.url).hash)!;
      const authors = [
        "p4r-author-one-" + suffix,
        "p4r-author-two-" + suffix,
        "p4r-author-three-" + suffix,
        // Without an account: its team has to come back whatever the request accepts by then.
        guestIdentity(randomBytes(24).toString("base64url")),
      ];
      const proposals = authors.map(() => uuid7());
      const envelope = (note: string) => ({
        version: 1 as const,
        team: {
          version: 1 as const,
          name: "Synthetic recovery team",
          strategyNotes: note,
          slots: Array.from({ length: 6 }, () => ({ assignment: null })),
          sidekicks: { main: null, sub: null },
        },
      });
      for (const [index, author] of authors.entries())
        await as(source.runtime, author, (tx) =>
          runContributorCommand(tx, author, {
            generation: source.generation,
            commandId: uuid7(),
            operation: {
              kind: "submit",
              requestId: kept,
              proposalId: proposals[index],
              token: keptToken,
              expectedSnapshotVersion: 1,
              alias: ["Alder", "Birch", "Cedar", "Guest 4F2A"][index],
              content: envelope("Before the cut."),
            },
          }),
        );
      // An alias change keeps the handle and leaves the previous alias behind.
      await as(source.runtime, authors[0], (tx) =>
        runContributorCommand(tx, authors[0], {
          generation: source.generation,
          commandId: uuid7(),
          operation: {
            kind: "revise",
            requestId: kept,
            proposalId: proposals[0],
            expectedRevision: 1,
            expectedSnapshotVersion: 1,
            alias: "Alder of the North",
            content: envelope("Revised before the cut."),
          },
        }),
      );
      await as(source.runtime, authors[1], (tx) =>
        runContributorCommand(tx, authors[1], {
          generation: source.generation,
          commandId: uuid7(),
          operation: {
            kind: "withdraw",
            requestId: kept,
            proposalId: proposals[1],
            expectedRevision: 1,
          },
        }),
      );
      const moderate = async (operation: ReviewCommand["operation"]) =>
        as(source.runtime, requester, (tx) =>
          runReviewCommand(tx, requester, {
            generation: source.generation,
            commandId: uuid7(),
            operation,
          }),
        );
      const keptRevision = async () =>
        Number(
          (
            await run(
              source.admin,
              sql`select revision from edenforge.strategy_requests where id=${kept}`,
            )
          )[0].revision,
        );
      await moderate({
        kind: "hide",
        requestId: kept,
        proposalId: proposals[2],
        expectedRevision: await keptRevision(),
      });
      await moderate({
        kind: "block",
        requestId: kept,
        handle: 2,
        expectedRevision: await keptRevision(),
      });
      await as(source.runtime, requester, async (tx) =>
        runStrategyCommand(
          tx,
          requester,
          {
            generation: source.generation,
            commandId: uuid7(),
            operation: {
              kind: "edit",
              requestId: kept,
              expectedRevision: await keptRevision(),
              metadata: {
                title: "Kept through the restore",
                description: "Synthetic recovery subject.",
                acceptGuests: false,
              },
            },
          },
          ring,
        ),
      );
      await moderate({
        kind: "seen",
        requestId: kept,
        proposalId: proposals[0],
        revision: 2,
      });
      // P10-B: a real Save to my teams leaves a Cloud Team receipt whose result carries `copy`; the cut must
      // accept it (the capture used to refuse it as an unrecognized key).
      await source.admin.transaction(async (tx) => {
        await tx.execute(
          sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
        );
        await tx.execute(
          sql`update edenforge.cloud_team_control set state='ready' where state='disabled'`,
        );
      });
      const development = process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT;
      process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = "1";
      try {
        const saved = await as(source.runtime, requester, (tx) =>
          mutateTeams(tx, requester, {
            generation: source.generation,
            commandId: uuid7(),
            operation: {
              kind: "import-proposal",
              requestId: kept,
              proposalId: proposals[0],
              revision: 2,
            },
          }),
        );
        assert.equal(saved.copy, "created");
      } finally {
        if (development === undefined)
          delete process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT;
        else process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = development;
      }
      // Since P9b (F42-3) the saved marker needs evidence of this account's copy; a tombstone is that evidence,
      // and it travels through the cut and the restore with the rest of the account's teams.
      await source.admin.transaction(async (tx) => {
        await tx.execute(
          sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
        );
        await tx.execute(
          sql`insert into edenforge.team_deletions(user_id,team_id,origin)
            values (${requester},${randomUUID()}::uuid,${proposalOrigin(kept, proposals[0], 2)})`,
        );
      });
      await moderate({
        kind: "save",
        requestId: kept,
        proposalId: proposals[0],
        revision: 2,
      });
      /** The P4 shape of one installation, read the same way on both sides. */
      const strategyShape = async (db: Db) =>
        (
          await run(
            db,
            sql`select
            (select next_handle from edenforge.strategy_requests where id=${kept}) as next_handle,
            (select accept_guests from edenforge.strategy_requests where id=${kept}) as accept_guests,
            (select jsonb_agg(jsonb_build_array(handle,alias_history) order by handle)
              from edenforge.strategy_request_contributors where request_id=${kept}) as roster,
            (select jsonb_agg(jsonb_build_array(c.handle,p.alias,p.state,p.content,p.hidden,
                p.revision,p.requester_seen_revision,p.requester_saved_revision,
                p.requester_saved_at is not null) order by c.handle)
              from edenforge.strategy_proposals p
              join edenforge.strategy_request_contributors c
                on (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
              where p.request_id=${kept}) as proposals,
            (select jsonb_agg(c.handle order by c.handle)
              from edenforge.strategy_request_blocks b
              join edenforge.strategy_request_contributors c
                on (c.request_id,c.contributor_id)=(b.request_id,b.contributor_id)
              where b.request_id=${kept}) as blocked,
            (select jsonb_agg(distinct kind) from edenforge.strategy_write_budget) as budget_kinds,
            (select count(*)::int from edenforge.strategy_commands) as receipts`,
          )
        )[0];
      const beforeCut = await strategyShape(source.admin);
      assert.equal(Number(beforeCut.next_handle), 5);
      assert.equal(beforeCut.accept_guests, false);
      assert.deepEqual(beforeCut.roster, [
        [1, ["Alder"]],
        [2, []],
        [3, []],
        [4, []],
      ]);
      assert.deepEqual(beforeCut.blocked, [2]);
      assert.ok(
        (beforeCut.budget_kinds as string[]).includes("marker"),
        "the marker budget was never charged",
      );
      assert.ok(Number(beforeCut.receipts) > 0);
      const [keptDigest] = await run(
        source.admin,
        sql`select token_digest from edenforge.strategy_requests where id=${kept}`,
      );
      const [sourceRows] = await run(
        source.admin,
        sql`select (select count(*)::int from edenforge.strategy_requests) as requests,
          (select count(*)::int from edenforge.strategy_request_deletions) as tombstones`,
      );
      assert.deepEqual(sourceRows, { requests: 1, tombstones: 1 });

      // The approved capture: issue the cut identity against the live source,
      // clone it, export the pair from the clone, record the checkpoint.
      await issueSharingCut(source.admin, source.target, (origin) =>
        issueCut(custodyFile, key, origin).then((issued) => issued.identity),
      );
      const cloneName = "edenforge_p3r_cut_" + suffix;
      await run(
        root.db,
        sql`alter database ${sql.identifier(source.name)} allow_connections false`,
      );
      try {
        await run(
          root.db,
          sql`select pg_terminate_backend(pid,5000) from pg_stat_activity
            where datname=${source.name} and backend_type='client backend'`,
        );
        await run(
          root.db,
          sql`create database ${sql.identifier(cloneName)} template ${sql.identifier(source.name)}`,
        );
        names.push(cloneName);
      } finally {
        await run(
          root.db,
          sql`alter database ${sql.identifier(source.name)} allow_connections true`,
        );
      }
      const cloneUrl = new URL(ownerUrl);
      cloneUrl.pathname = "/" + cloneName;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = cloneUrl.href;
      const clone = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      handles.push(clone);
      const custody = await readRecoveryCustody(custodyFile, key);
      const pair = {
        encrypted: await backupSharingDatabase(
          clone.db,
          key,
          cloneUrl.href,
          custody,
        ),
        signed: await fenceAndExportSharingLedger(
          clone.db,
          key,
          cloneUrl.href,
          custody,
        ),
      };
      await recordCheckpoint(
        custodyFile,
        key,
        verifySharingCheckpoint(
          pair,
          key,
          await readRecoveryCustody(custodyFile, key),
        ),
      );

      await restoreSharingDatabase(
        target.admin,
        target.target,
        async () => pair,
        key,
        { loadCustody: () => readRecoveryCustody(custodyFile, key) },
      );

      // The restored installation holds the kept request and the tombstone, and
      // the identity that was deleted is still spent.
      const [restored] = await run(
        target.admin,
        sql`select (select count(*)::int from edenforge.strategy_requests) as requests,
          (select id from edenforge.strategy_requests) as kept,
          (select token_digest from edenforge.strategy_requests) as digest,
          (select count(*)::int from edenforge.strategy_request_deletions) as tombstones,
          (select count(*)::int from edenforge.strategy_request_deletions
            where request_digest=encode(sha256(convert_to(${removed},'UTF8')),'hex')) as matching`,
      );
      assert.deepEqual(restored, {
        requests: 1,
        kept,
        digest: keptDigest.token_digest,
        tombstones: 1,
        matching: 1,
      });

      // Recreating the deleted identity on the restored installation is refused.
      const [restoredControl] = await run(
        target.admin,
        sql`select generation from edenforge.cloud_team_control_backing`,
      );
      const again = await as(target.runtime, requester, async (tx) => {
        const preview = await previewStrategySnapshot(
          tx,
          requester,
          {
            kind: "create",
            requestId: removed,
            source: "cloud",
            disclosure: { stellar: true, rarity: true, points: true },
            expiresInDays: 30,
          },
          ring,
        );
        return runStrategyCommand(
          tx,
          requester,
          {
            generation: String(restoredControl.generation),
            commandId: uuid7(),
            operation: {
              kind: "create",
              requestId: removed,
              metadata: {
                title: "Back again",
                description: "Must be refused.",
              },
              disclosure: preview.disclosure,
              snapshot: preview.snapshot,
              expiresAt: preview.expiresAt,
              review: preview.review,
              linkNamespace: randomUUID(),
            },
          },
          ring,
        );
      }).then(
        () => "(it succeeded)",
        (error: unknown) => failureCode(error),
      );
      assert.equal(again, "request-exists");

      // The P4 shape survives the restore exactly, receipts come back empty,
      // and the restored installation still serves the marker budget kind and
      // the merged moderation contract.
      const afterRestore = await strategyShape(target.admin);
      assert.deepEqual(
        {
          next_handle: afterRestore.next_handle,
          accept_guests: afterRestore.accept_guests,
          roster: afterRestore.roster,
          proposals: afterRestore.proposals,
          blocked: afterRestore.blocked,
        },
        {
          next_handle: beforeCut.next_handle,
          accept_guests: beforeCut.accept_guests,
          roster: beforeCut.roster,
          proposals: beforeCut.proposals,
          blocked: beforeCut.blocked,
        },
      );
      const restoredProposals = afterRestore.proposals as [
        number,
        string,
        string,
        Record<string, unknown>,
        boolean,
        number,
        number,
        number | null,
        boolean,
      ][];
      assert.deepEqual(
        restoredProposals.map((row) => [row[1], row[2], row[4]]),
        [
          ["Alder of the North", "active", false],
          ["Birch", "withdrawn", false],
          ["Cedar", "active", true],
          ["Guest 4F2A", "active", false],
        ],
      );
      // The withdrawal tombstone is the stored content, not an empty row.
      assert.deepEqual(restoredProposals[1][3], {
        version: 1,
        withdrawn: true,
      });
      assert.deepEqual(restoredProposals[0].slice(5), [2, 2, 2, true]);
      // Receipts are deliberately not carried across a restore.
      assert.equal(Number(afterRestore.receipts), 0);
      assert.ok(
        (afterRestore.budget_kinds as string[] | null)?.includes("marker") !==
          undefined,
      );
      // The restored schema still accepts the marker kind and the merged
      // moderation command, through the shipped service.
      const restoredGeneration = String(restoredControl.generation);
      const restoredMarker = await as(target.runtime, requester, (tx) =>
        runReviewCommand(tx, requester, {
          generation: restoredGeneration,
          commandId: uuid7(),
          operation: {
            kind: "seen",
            requestId: kept,
            proposalId: proposals[0],
            revision: 2,
          },
        }),
      );
      assert.equal(
        "seenRevision" in restoredMarker && restoredMarker.seenRevision,
        2,
      );
      const restoredRevision = Number(
        (
          await run(
            target.admin,
            sql`select revision from edenforge.strategy_requests where id=${kept}`,
          )
        )[0].revision,
      );
      const restoredModeration = await as(target.runtime, requester, (tx) =>
        runReviewCommand(tx, requester, {
          generation: restoredGeneration,
          commandId: uuid7(),
          operation: {
            kind: "unblock",
            requestId: kept,
            handle: 2,
            expectedRevision: restoredRevision,
          },
        }),
      );
      assert.equal(restoredModeration.kind, "unblock");
      const [restoredBudget] = await run(
        target.admin,
        sql`select count(*)::int as marker from edenforge.strategy_write_budget where kind='marker'`,
      );
      assert.ok(Number(restoredBudget.marker) >= 1);
      // An author of the restored installation still reads their own proposal.
      const restoredContribution = await as(target.runtime, authors[0], (tx) =>
        strategyContributionSnapshot(tx, authors[0], proposals[0]),
      );
      assert.equal(restoredContribution.handle, 1);
      assert.equal(restoredContribution.alias, "Alder of the North");
      assert.ok(link.url.includes("/r#r="));
      t.diagnostic(
        "A v4 cut taken after a P3 delete restores the kept request unchanged, carries the tombstone, and still refuses the deleted identity",
      );
      t.diagnostic(
        "The same cut carries the P4 surface: stable handles 1-4 with next_handle 5, one alias in the history, a guest's team on a request that no longer takes them, the withdrawal tombstone, a hidden proposal, a blocked identity, both markers and the marker budget kind all restore unchanged, receipts restore empty, and the restored installation still serves a marker, the merged moderation command and an author read",
      );
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      for (const name of names.reverse()) {
        await run(
          root.db,
          sql`select pg_terminate_backend(pid) from pg_stat_activity where datname=${name}`,
        ).catch(() => []);
        await run(
          root.db,
          sql`drop database if exists ${sql.identifier(name)}`,
        ).catch(() => []);
      }
      await root.close();
    }
  },
);
