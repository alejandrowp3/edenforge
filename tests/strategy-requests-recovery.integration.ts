// A real v4 cut, ledger and restore round trip for a request deleted through
// the P3 command. It reuses the approved recovery workflow unchanged: custody
// is initialized, Strategy Requests are activated, a cut identity is issued
// against the live source, the capture is cloned, its artifacts are exported
// and verified as a checkpoint, and the restore runs through
// restoreSharingDatabase. Disposable Development databases only.
import assert from "node:assert/strict";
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
    assert.equal(
      ownerUrl.hostname.split(".")[0],
      process.env.EDENFORGE_P3_DISPOSABLE_COMPUTE,
      "This rehearsal runs only on the disposable P3 compute",
    );
    assert.notEqual(ownerUrl.hostname.split(".")[0], "ep-round-water-bbcg0p0g");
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
      assert.ok(link.url.includes("/r#r="));
      t.diagnostic(
        "A v4 cut taken after a P3 delete restores the kept request unchanged, carries the tombstone, and still refuses the deleted identity",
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
