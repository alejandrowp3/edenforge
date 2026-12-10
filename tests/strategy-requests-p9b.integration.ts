/**
 * P9b Save to my teams on a real database: authorization, exact revision,
 * origin idempotency, tombstones, capacity, marker and the races with
 * withdrawal, revision and moderation.
 *
 * It provisions a throwaway database inside a disposable QA branch, exactly as
 * the P4 rehearsal does, and refuses any other target (scripts/disposable-qa).
 * Run with the P4 harness's variables:
 *   pnpm test:strategy-p9b
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import {
  mutateTeams,
  proposalConfirmation,
  proposalOrigin,
  TeamFailure,
} from "../src/server/db/teams.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  previewStrategySnapshot,
  runStrategyCommand,
  strategyCode,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import { runContributorCommand } from "../src/server/strategy-requests/contributor.ts";
import {
  runReviewCommand,
  strategyRequestProposals,
} from "../src/server/strategy-requests/review.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";
import type { ContributorCommand } from "../src/features/strategy-requests/contributor-api.ts";
import type { ReviewCommand } from "../src/features/strategy-requests/review-api.ts";
import type { TeamCommand } from "../src/features/team-builder/cloud-contract.ts";
import { maxGuestTeams } from "../src/features/team-builder/library.ts";

const ring = parseKeyring(
  JSON.stringify({
    current: 1,
    keys: { 1: randomBytes(32).toString("base64url") },
  }),
);
function v7(offsetMs = 0) {
  const stamp = (Date.now() + offsetMs).toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}
const codeOf = (error: unknown): string => {
  if (error instanceof TeamFailure) return error.code;
  const mapped = strategyCode(error);
  if (mapped) return mapped[0];
  if (error instanceof Error && error.cause) return codeOf(error.cause);
  return error instanceof Error ? error.message : String(error);
};
const settle = <T>(work: Promise<T>) =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, code: codeOf(error), error }),
  );

const failCode = (r: { ok: true } | { ok: false; code: string }) =>
  r.ok ? "(succeeded)" : r.code;

const envelope = (forms: string[], note: string, guidance = "Burst on 3") => ({
  version: 1 as const,
  team: {
    version: 1 as const,
    name: "Synthetic P9b team",
    purpose: "Clear the gate",
    strategyNotes: note,
    slots: [
      { intent: "Opener", assignment: { formId: forms[0], notes: "Lead" } },
      { assignment: { formId: forms[1] } },
      { assignment: { formId: forms[2] } },
      { assignment: null },
      { assignment: null },
      { assignment: null },
    ],
    sidekicks: {
      main: { kind: "catalog" as const, formId: forms[3] },
      sub: { kind: "user-defined" as const, name: "Medic", style: "Heal" },
    },
  },
  guidance: { phases: [{ steps: [{ text: guidance, turn: 3 }] }] },
  videos: [{ id: "abcdefghijk", start: 5, note: "The opening" }],
});

test("P9b Save to my teams on a disposable database", async (t) => {
  const ownerUrl = new URL(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtimeUrl = new URL(
    process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
  );
  await verifyDisposableQaTarget(process.env, "strategy-p4");
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), ownerUrl.hostname);
  assert.equal(ownerUrl.pathname, "/edenforge_test");

  const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const suffix = randomBytes(5).toString("hex");
  const name = "edenforge_p9b_" + suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`);
  const admin = new URL(ownerUrl);
  const player = new URL(runtimeUrl);
  admin.pathname = player.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
  process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = "1";
  const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 24);
  t.after(async () => {
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerUrl.href;
    process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
    await Promise.all([owner.close(), runtime.close()]);
    await root.db
      .execute(
        sql`select pg_terminate_backend(pid,5000) from pg_stat_activity where datname=${name}`,
      )
      .catch(() => undefined);
    await root.db.execute(sql`drop database if exists ${sql.identifier(name)}`);
    await root.close();
  });

  // ------------------------------------------------ the whole schema, live
  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  const folder = join(tmpdir(), `edenforge-p9b-${suffix}`);
  mkdirSync(join(folder, "meta"), { recursive: true });
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify(journal));
  for (const entry of journal.entries)
    copyFileSync(
      join("drizzle", entry.tag + ".sql"),
      join(folder, entry.tag + ".sql"),
    );
  await migrate(owner.db, {
    migrationsFolder: folder,
    migrationsSchema: "edenforge_migrations",
  });
  await seedCatalog(owner.db);
  const maintain = (statement: ReturnType<typeof sql>) =>
    owner.db.transaction(async (tx) => {
      await tx.execute(
        sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
      );
      return (await tx.execute(statement)).rows;
    });
  await maintain(
    sql`update edenforge.cloud_team_control set state='ready' where state='disabled'`,
  );
  await maintain(
    sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
        strategy_activation_generation=generation,
        strategy_activation_release=${"c".repeat(40)} where singleton`,
  );
  const [control] = (
    await owner.db.execute(
      sql`select generation from edenforge.cloud_team_control_backing`,
    )
  ).rows;
  const generation = String(control.generation);
  const forms = (
    await owner.db.execute(
      sql`select id from edenforge.character_forms order by id limit 6`,
    )
  ).rows.map((row) => String(row.id));

  const as = <T>(
    account: string,
    work: (tx: CollectionTransaction) => Promise<T>,
  ) =>
    withCollectionSession(
      async () => ({ user: { id: account } }),
      work,
      runtime.db,
    );
  const requester = "p9b-requester-" + suffix;
  const stranger = "p9b-stranger-" + suffix;
  const contributor = "p9b-contributor-" + suffix;
  const second = "p9b-second-" + suffix;

  const teams = (
    account: string,
    operation: TeamCommand["operation"],
    commandId = v7(),
  ) =>
    as(account, (tx) =>
      mutateTeams(tx, account, { generation, commandId, operation }),
    );
  const save = (
    account: string,
    requestId: string,
    proposalId: string,
    revision: number,
    extra: { confirmation?: string; commandId?: string } = {},
  ) =>
    teams(
      account,
      {
        kind: "import-proposal",
        requestId,
        proposalId,
        revision,
        ...(extra.confirmation ? { confirmation: extra.confirmation } : {}),
      },
      extra.commandId,
    );
  const contribute = (
    account: string,
    operation: ContributorCommand["operation"],
  ) =>
    as(account, (tx) =>
      runContributorCommand(tx, account, {
        generation,
        commandId: v7(),
        operation,
      }),
    );
  const review = (account: string, operation: ReviewCommand["operation"]) =>
    as(account, (tx) =>
      runReviewCommand(tx, account, { generation, commandId: v7(), operation }),
    );
  const requestRevision = async (account: string, requestId: string) =>
    (
      await as(account, (tx) =>
        strategyRequestProposals(tx, account, requestId, "all"),
      )
    ).revision;
  const libraryOf = async (account: string) =>
    (
      await owner.db.execute(
        sql`select team_id, revision, origin, team from edenforge.teams where user_id=${account} order by team_id`,
      )
    ).rows;

  async function makeRequest(account: string) {
    const id = v7();
    await maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${account} and kind='request'`,
    );
    const preview = await as(account, (tx) =>
      previewStrategySnapshot(
        tx,
        account,
        {
          kind: "create",
          requestId: id,
          source: "guest-published",
          disclosure: { stellar: true, rarity: true, points: false },
          expiresInDays: 7,
          collection: {
            forms: Object.fromEntries(
              forms.map((form) => [form, { owned: true, stellar: false }]),
            ),
            points: {},
          },
        },
        ring,
      ),
    );
    await as(account, (tx) =>
      runStrategyCommand(
        tx,
        account,
        {
          generation,
          commandId: v7(),
          operation: {
            kind: "create",
            requestId: id,
            metadata: { title: "P9b request", description: "Synthetic." },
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
    const url = (
      await as(account, (tx) =>
        strategyRequestLink(tx, account, id, "https://edenforge.example", ring),
      )
    ).url;
    return { id, token: readRequestToken(new URL(url).hash)! };
  }
  async function propose(
    request: { id: string; token: string },
    author = contributor,
    note = "Open with the fast slot.",
  ) {
    const proposalId = v7();
    await maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${author}`,
    ).catch(() => undefined);
    await contribute(author, {
      kind: "submit",
      requestId: request.id,
      proposalId,
      token: request.token,
      expectedSnapshotVersion: 1,
      alias: "Alder",
      content: envelope(forms, note),
    });
    return proposalId;
  }
  const revise = (
    requestId: string,
    proposalId: string,
    revision: number,
    note: string,
  ) =>
    contribute(contributor, {
      kind: "revise",
      requestId,
      proposalId,
      expectedRevision: revision,
      expectedSnapshotVersion: 1,
      alias: "Alder",
      content: envelope(forms, note, "Changed guidance"),
    });

  const request = await makeRequest(requester);
  const p1 = await propose(request);

  // =========================================== authorized copy, D15, idempotency
  const first = await save(requester, request.id, p1, 1);
  assert.equal(first.copy, "created");
  assert.equal(first.teams?.length, 1);
  const copyId = first.teams![0].teamId;
  let library = await libraryOf(requester);
  assert.equal(library.length, 1);
  assert.equal(library[0].origin, proposalOrigin(request.id, p1, 1));
  const stored = JSON.stringify(library[0].team);
  assert.ok(stored.includes("Open with the fast slot."));
  assert.equal(stored.includes("Burst on 3"), false);
  assert.equal(stored.includes("abcdefghijk"), false);
  t.diagnostic(
    "authorized copy: one team, filed under the revision's origin, team + explanation only (D15)",
  );

  const replayId = v7();
  const replayA = await save(requester, request.id, p1, 1, {
    commandId: replayId,
  });
  const replayB = await save(requester, request.id, p1, 1, {
    commandId: replayId,
  });
  assert.deepEqual(replayA, replayB);
  assert.equal(replayA.copy, "existing");
  assert.equal(replayA.teams![0].teamId, copyId);
  assert.equal((await libraryOf(requester)).length, 1);
  t.diagnostic(
    "retry and fresh command both return the existing copy; no duplicate",
  );

  // =============================== concurrent same-origin saves (fresh proposal)
  const p2 = await propose(request, second, "Concurrent one.");
  const racing = await Promise.all(
    Array.from({ length: 6 }, () => settle(save(requester, request.id, p2, 1))),
  );
  assert.ok(
    racing.every((r) => r.ok),
    JSON.stringify(racing.filter((r) => !r.ok).map((r) => !r.ok && r.code)),
  );
  const ids = new Set(racing.map((r) => r.ok && r.value.teams![0].teamId));
  assert.equal(ids.size, 1);
  assert.equal(
    racing.filter((r) => r.ok && r.value.copy === "created").length,
    1,
  );
  assert.equal(
    (await libraryOf(requester)).filter(
      (row) => row.origin === proposalOrigin(request.id, p2, 1),
    ).length,
    1,
  );
  t.diagnostic(
    "six concurrent saves of one revision: one created, five existing, one row",
  );

  // ============================== the owner's modifications are kept and returned
  const edited = await teams(requester, {
    kind: "edit",
    teamId: copyId,
    revision: 1,
    edit: { kind: "details", details: { name: "My own name" } },
  });
  assert.equal(edited.teams![0].revision, 2);
  const afterEdit = await save(requester, request.id, p1, 1);
  assert.equal(afterEdit.copy, "existing");
  assert.deepEqual(afterEdit.teams, [{ teamId: copyId, revision: 2 }]);
  library = await libraryOf(requester);
  assert.equal(
    (library.find((row) => row.team_id === copyId)!.team as { name: string })
      .name,
    "My own name",
  );
  t.diagnostic("an edited copy is returned as it is, never overwritten");

  // ======================================== exact revision; new revision is new
  await revise(request.id, p1, 1, "Revised explanation.");
  assert.equal(
    failCode(await settle(save(requester, request.id, p1, 3))),
    "proposal-conflict",
  );
  // The revision-1 copy is still recovered after the proposal moved on.
  assert.equal((await save(requester, request.id, p1, 1)).copy, "existing");
  const rev2 = await save(requester, request.id, p1, 2);
  assert.equal(rev2.copy, "created");
  assert.notEqual(rev2.teams![0].teamId, copyId);
  assert.ok(
    JSON.stringify(
      (await libraryOf(requester)).find(
        (r) => r.team_id === rev2.teams![0].teamId,
      )!.team,
    ).includes("Revised explanation."),
  );
  t.diagnostic(
    "a stale revision is refused; revision 2 is an independent copy; revision 1 still recovers",
  );

  // ==================================================== marker after the copy
  const marked = await review(requester, {
    kind: "save",
    requestId: request.id,
    proposalId: p1,
    revision: 2,
  });
  assert.equal(marked.kind, "save");
  assert.equal((marked as { savedRevision: number }).savedRevision, 2);
  const listed = await as(requester, (tx) =>
    strategyRequestProposals(tx, requester, request.id, "all"),
  );
  assert.equal(
    listed.proposals.find((p) => p.proposalId === p1)!.savedRevision,
    2,
  );

  // ====================================== cross-account and wrong-request refusals
  const otherRequest = await makeRequest(stranger);
  for (const [account, requestId] of [
    [stranger, request.id],
    [stranger, otherRequest.id],
    [requester, otherRequest.id],
    [contributor, request.id],
  ] as const) {
    const outcome = await settle(save(account, requestId, p1, 2));
    assert.equal(
      outcome.ok ? "(created)" : outcome.code,
      "proposal-unavailable",
      `${account} ${requestId}`,
    );
  }
  assert.equal(
    failCode(await settle(save(requester, request.id, v7(), 1))),
    "proposal-unavailable",
  );
  assert.equal((await libraryOf(stranger)).length, 0);
  t.diagnostic(
    "another account, another request, the author and an unknown proposal: one indistinguishable refusal",
  );

  // ================================================== stale generation
  const stale = await settle(
    as(requester, (tx) =>
      mutateTeams(tx, requester, {
        generation: randomUUID(),
        commandId: v7(),
        operation: {
          kind: "import-proposal",
          requestId: request.id,
          proposalId: p1,
          revision: 2,
        },
      }),
    ),
  );
  assert.equal(stale.ok ? "" : stale.code, "stale-generation");

  // ======================================= hidden, blocked, withdrawn
  const p3 = await propose(request, contributor, "To be hidden.");
  await review(requester, {
    kind: "hide",
    requestId: request.id,
    proposalId: p3,
    expectedRevision: await requestRevision(requester, request.id),
  });
  assert.equal(
    failCode(await settle(save(requester, request.id, p3, 1))),
    "proposal-unavailable",
  );
  // An existing copy survives hiding and is still recovered.
  await review(requester, {
    kind: "hide",
    requestId: request.id,
    proposalId: p2,
    expectedRevision: await requestRevision(requester, request.id),
  });
  assert.equal((await save(requester, request.id, p2, 1)).copy, "existing");

  const blockedRequest = await makeRequest(requester);
  const p4 = await propose(blockedRequest, contributor, "Blocked author.");
  const handle = (
    await as(requester, (tx) =>
      strategyRequestProposals(tx, requester, blockedRequest.id, "all"),
    )
  ).proposals.find((p) => p.proposalId === p4)!.handle;
  await review(requester, {
    kind: "block",
    requestId: blockedRequest.id,
    handle,
    expectedRevision: await requestRevision(requester, blockedRequest.id),
  });
  assert.equal(
    failCode(await settle(save(requester, blockedRequest.id, p4, 1))),
    "proposal-unavailable",
  );

  const withdrawRequest = await makeRequest(requester);
  const p5 = await propose(withdrawRequest, contributor, "Withdrawn later.");
  const kept = await save(requester, withdrawRequest.id, p5, 1);
  const p6 = await propose(withdrawRequest, second, "Withdrawn before.");
  for (const [author, proposalId] of [
    [contributor, p5],
    [second, p6],
  ] as const)
    await contribute(author, {
      kind: "withdraw",
      requestId: withdrawRequest.id,
      proposalId,
      expectedRevision: 1,
    });
  assert.equal(
    failCode(await settle(save(requester, withdrawRequest.id, p6, 1))),
    "proposal-unavailable",
  );
  assert.ok(
    (await libraryOf(requester)).some(
      (row) => row.team_id === kept.teams![0].teamId,
    ),
  );
  t.diagnostic(
    "hidden, blocked and withdrawn proposals cannot be newly saved; copies made earlier stay",
  );

  // ============================================ tombstone after deletion
  const library2 = await libraryOf(requester);
  const doomed = library2.find((row) => row.team_id === rev2.teams![0].teamId)!;
  await teams(requester, {
    kind: "delete",
    teamId: String(doomed.team_id),
    revision: Number(doomed.revision),
  });
  const again = await settle(save(requester, request.id, p1, 2));
  assert.equal(again.ok ? "" : again.code, "copy-confirmation");
  const detail = !again.ok
    ? ((again.error as TeamFailure).detail as Record<string, unknown>)
    : undefined;
  const origin = proposalOrigin(request.id, p1, 2);
  assert.equal(
    detail?.confirmation,
    proposalConfirmation(requester, origin, [String(doomed.team_id)]),
  );
  assert.equal(
    failCode(
      await settle(
        save(requester, request.id, p1, 2, { confirmation: "0".repeat(64) }),
      ),
    ),
    "copy-confirmation",
  );
  // Two dialogs were shown the same deletion and both confirm at once: one new copy, never two.
  const c1 = String(detail!.confirmation);
  const recreatedId = v7();
  const both = await Promise.all([
    settle(
      save(requester, request.id, p1, 2, {
        confirmation: c1,
        commandId: recreatedId,
      }),
    ),
    settle(save(requester, request.id, p1, 2, { confirmation: c1 })),
  ]);
  assert.ok(both.every((r) => r.ok));
  const recreated = (
    both[0] as { ok: true; value: Awaited<ReturnType<typeof save>> }
  ).value;
  const twin = (
    both[1] as { ok: true; value: Awaited<ReturnType<typeof save>> }
  ).value;
  assert.deepEqual([recreated.copy, twin.copy].sort(), ["created", "existing"]);
  assert.equal(recreated.teams![0].teamId, twin.teams![0].teamId);
  const t2 = recreated.teams![0].teamId;
  assert.notEqual(t2, doomed.team_id);
  assert.equal(
    (await libraryOf(requester)).filter((row) => row.origin === origin).length,
    1,
  );
  assert.equal((await save(requester, request.id, p1, 2)).copy, "existing");
  t.diagnostic(
    "a deleted copy is never brought back silently; an explicit confirmation makes one new copy, even confirmed twice at once",
  );

  // R1 F42-2: the recreated copy is deleted too. The earlier confirmation answered for the first deletion
  // only, so a distinct command carrying it is refused with a new confirmation for both deletions.
  await teams(requester, { kind: "delete", teamId: t2, revision: 1 });
  const replayed = await settle(
    save(requester, request.id, p1, 2, { confirmation: c1 }),
  );
  assert.equal(failCode(replayed), "copy-confirmation");
  const c2 = String(
    (
      (replayed as { error: TeamFailure }).error.detail as Record<
        string,
        unknown
      >
    ).confirmation,
  );
  assert.notEqual(c2, c1);
  assert.equal(
    c2,
    proposalConfirmation(
      requester,
      origin,
      [String(doomed.team_id), t2].sort(),
    ),
  );
  assert.equal(
    (await libraryOf(requester)).filter((row) => row.origin === origin).length,
    0,
    "the earlier confirmation created nothing",
  );
  // The exact replay of the successful recreation returns its receipt and resurrects nothing.
  const receipt = await save(requester, request.id, p1, 2, {
    confirmation: c1,
    commandId: recreatedId,
  });
  assert.equal(receipt.teams![0].teamId, t2);
  assert.equal(
    (await libraryOf(requester)).filter((row) => row.origin === origin).length,
    0,
    "an exact replay brings no deleted copy back",
  );
  // The new confirmation makes exactly one new, independent copy.
  const t3 = await save(requester, request.id, p1, 2, { confirmation: c2 });
  assert.equal(t3.copy, "created");
  assert.ok(![String(doomed.team_id), t2].includes(t3.teams![0].teamId));
  await teams(requester, {
    kind: "edit",
    teamId: t3.teams![0].teamId,
    revision: 1,
    edit: { kind: "details", details: { name: "Requester's own name" } },
  });
  const kept3 = await save(requester, request.id, p1, 2, { confirmation: c2 });
  assert.equal(kept3.copy, "existing");
  assert.equal(kept3.teams![0].teamId, t3.teams![0].teamId);
  const rows3 = (await libraryOf(requester)).filter(
    (row) => row.origin === origin,
  );
  assert.equal(rows3.length, 1);
  assert.equal(
    (rows3[0].team as { name: string }).name,
    "Requester's own name",
  );
  const tombs = (
    await owner.db.execute(
      sql`select team_id::text as team_id from edenforge.team_deletions where user_id=${requester} and origin=${origin} order by team_id`,
    )
  ).rows.map((row) => String(row.team_id));
  assert.deepEqual(tombs, [String(doomed.team_id), t2].sort());
  t.diagnostic(
    "R1 F42-2: a later deletion invalidates an earlier confirmation; replay resurrects nothing; edits and tombstones stay",
  );

  // R1 F42-3: the saved marker needs evidence of a copy of that revision, by this account.
  {
    const marker = "p9b-marker-" + suffix;
    const markRequest = await makeRequest(marker);
    const pm = await propose(markRequest, contributor, "Marker evidence.");
    const markOrigin = proposalOrigin(markRequest.id, pm, 1);
    const mark = (revision: number, kind: "save" | "seen" = "save") =>
      settle(
        review(marker, {
          kind,
          requestId: markRequest.id,
          proposalId: pm,
          revision,
        }),
      );
    const savedOf = async () =>
      (
        await as(marker, (tx) =>
          strategyRequestProposals(tx, marker, markRequest.id, "all"),
        )
      ).proposals.find((p) => p.proposalId === pm)!.savedRevision;
    // No copy at all.
    assert.equal(failCode(await mark(1)), "copy-missing");
    assert.equal(await savedOf(), null);
    // Another account's evidence for the same revision authorizes nothing.
    await owner.db.execute(
      sql`insert into edenforge.team_deletions(user_id,team_id,origin) values (${stranger},${randomUUID()}::uuid,${markOrigin})`,
    );
    assert.equal(failCode(await mark(1)), "copy-missing");
    // A stale generation is refused before anything else.
    const stale = await settle(
      as(marker, (tx) =>
        runReviewCommand(tx, marker, {
          generation: randomUUID(),
          commandId: v7(),
          operation: {
            kind: "save",
            requestId: markRequest.id,
            proposalId: pm,
            revision: 1,
          },
        }),
      ),
    );
    assert.equal(failCode(stale), "stale-generation");
    // Seen markers are unaffected.
    assert.ok((await mark(1, "seen")).ok);
    // After a confirmed copy, the marker is accepted.
    const copied = await save(marker, markRequest.id, pm, 1);
    assert.equal(copied.copy, "created");
    // Repair after the copy was deleted: its tombstone is the evidence.
    await teams(marker, {
      kind: "delete",
      teamId: copied.teams![0].teamId,
      revision: 1,
    });
    assert.ok((await mark(1)).ok);
    assert.equal(await savedOf(), 1);
    // The proposal advances: revision 1's marker can still be repaired; revision 2 was never copied.
    await revise(markRequest.id, pm, 1, "Marker evidence, revised.");
    assert.ok((await mark(1)).ok);
    assert.equal(failCode(await mark(2)), "copy-missing");
    assert.equal(await savedOf(), 1);
    assert.equal((await save(marker, markRequest.id, pm, 2)).copy, "created");
    assert.ok((await mark(2)).ok);
    assert.equal(await savedOf(), 2);
    t.diagnostic(
      "R1 F42-3: a saved marker needs this account's copy or its tombstone; repair after deletion and after a new revision works; seen and generation unchanged",
    );
  }

  // ================================================================ capacity
  const full = "p9b-full-" + suffix;
  const fullRequest = await makeRequest(full);
  const p7 = await propose(fullRequest, contributor, "Capacity.");
  for (let i = 0; i < maxGuestTeams; i++)
    await teams(full, { kind: "create", name: `Team ${i}` });
  assert.equal(
    failCode(await settle(save(full, fullRequest.id, p7, 1))),
    "team-capacity",
  );
  assert.equal((await libraryOf(full)).length, maxGuestTeams);
  t.diagnostic("a full library refuses a new copy and changes nothing");

  // ====================================== races at the serialization point
  // The copy waits at the library lock while the other writer commits, so the
  // copy's authorization read must see that commit.
  async function heldAtLibraryLock<T>(
    account: string,
    during: () => Promise<unknown>,
    work: () => Promise<T>,
  ) {
    let release!: () => void;
    const released = new Promise<void>((done) => (release = done));
    let locked!: () => void;
    const lockedNow = new Promise<void>((done) => (locked = done));
    const holder = owner.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${account},983043))`,
      );
      locked();
      await released;
    });
    await lockedNow;
    const pending = settle(work());
    await new Promise((done) => setTimeout(done, 400));
    await during();
    release();
    await holder;
    return pending;
  }
  // Fresh requesters: an account keeps at most three open requests.
  const racer = "p9b-racer-" + suffix;
  const freer = "p9b-freer-" + suffix;
  const raceRequest = await makeRequest(racer);
  const r1 = await propose(raceRequest, contributor, "Race withdraw.");
  const vsWithdraw = await heldAtLibraryLock(
    racer,
    () =>
      contribute(contributor, {
        kind: "withdraw",
        requestId: raceRequest.id,
        proposalId: r1,
        expectedRevision: 1,
      }),
    () => save(racer, raceRequest.id, r1, 1),
  );
  assert.equal(
    vsWithdraw.ok ? "(created)" : vsWithdraw.code,
    "proposal-unavailable",
  );

  const r2 = await propose(raceRequest, second, "Race revise.");
  const vsRevise = await heldAtLibraryLock(
    racer,
    () =>
      contribute(second, {
        kind: "revise",
        requestId: raceRequest.id,
        proposalId: r2,
        expectedRevision: 1,
        expectedSnapshotVersion: 1,
        alias: "Alder",
        content: envelope(forms, "Moved on."),
      }),
    () => save(racer, raceRequest.id, r2, 1),
  );
  assert.equal(vsRevise.ok ? "(created)" : vsRevise.code, "proposal-conflict");

  const r3Request = await makeRequest(racer);
  const r3 = await propose(r3Request, contributor, "Race hide.");
  const vsHide = await heldAtLibraryLock(
    racer,
    async () =>
      review(racer, {
        kind: "hide",
        requestId: r3Request.id,
        proposalId: r3,
        expectedRevision: await requestRevision(racer, r3Request.id),
      }),
    () => save(racer, r3Request.id, r3, 1),
  );
  assert.equal(vsHide.ok ? "(created)" : vsHide.code, "proposal-unavailable");
  t.diagnostic(
    "withdraw, revise and hide committed while the copy waited: the copy sees each and refuses",
  );

  // Free-running: every outcome is one of the two serial orders.
  const freeRequest = await makeRequest(freer);
  for (let round = 0; round < 8; round++) {
    const author = round % 2 ? second : contributor;
    const id = await propose(freeRequest, author, `Free ${round}.`);
    const [copy, withdraw] = await Promise.all([
      settle(save(freer, freeRequest.id, id, 1)),
      settle(
        contribute(author, {
          kind: "withdraw",
          requestId: freeRequest.id,
          proposalId: id,
          expectedRevision: 1,
        }),
      ),
    ]);
    assert.ok(withdraw.ok, withdraw.ok ? "" : withdraw.code);
    assert.ok(
      copy.ok
        ? copy.value.copy === "created"
        : copy.code === "proposal-unavailable",
      JSON.stringify(copy),
    );
    const rows = (await libraryOf(freer)).filter(
      (row) => row.origin === proposalOrigin(freeRequest.id, id, 1),
    );
    assert.equal(rows.length, copy.ok ? 1 : 0);
  }
  t.diagnostic(
    "free-running copy vs withdraw: either the copy came first and stays, or it was refused with nothing written",
  );
});
