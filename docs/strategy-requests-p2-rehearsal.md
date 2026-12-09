# P2 foundation rehearsal

The historical P2 audit runs only from a checkout of the exact P2 release
commit, against a disposable EdenForge-QA branch prepared for it.
`pnpm test:historical-p2` enforces both before it opens a connection.

## Why it runs from a pinned checkout

This audit calls `edenforge.strategy_submit_proposal` directly as the runtime.
Migration `0015` revoked that privilege, so the audit only holds against the
schema P2 shipped, and it must never be migrated with the current journal. The
launcher runs the suite with the baseline checkout as its working directory, so
its journal, application code and database verifier are the ones P2 shipped.

## The checkouts

The launcher requires exactly `ae4b76ffed977ae8a88545555ca303d070465498`. The
`s1b-p2-baseline` tag carries the same migrations, suite and verifier, but it is
a different commit and the launcher refuses it: the audit records one exact
provenance. Before connecting, the launcher also checks that the checkout's last
migration is `0013` with the baseline's exact bytes and that its tracked files
are unmodified.

```powershell
git worktree add --detach ../EdenForge-p2-baseline ae4b76ffed977ae8a88545555ca303d070465498
```

```powershell
pnpm --dir ../EdenForge-p2-baseline install --frozen-lockfile
```

The suite also needs P2a as `EDENFORGE_P2_BRIDGE_CHECKOUT` and the clean shipped
checkout at `ca650d3e09894c48b988461e16265db8b8ac6038` as
`EDENFORGE_P2_R20_CHECKOUT`, each with its locked dependencies installed.

## Preparing a disposable QA branch

Use only EdenForge-QA, `rapid-dream-09531232`, with synthetic data. Create a new
branch there for this run; its persistent `main` branch (`ep-steep-frog-av0ysqlu`)
and the original EdenForge project are refused by name.

1. Create the database `edenforge_test` on the new branch.
2. From the baseline checkout, run its own `pnpm db:migrate` against that
   database. Migration `0001` creates `edenforge_runtime`; never create that role
   through the Neon API, which would make it a member of `neon_superuser` and
   the migration would reject it. Then set its password in SQL with
   `ALTER ROLE edenforge_runtime PASSWORD '…'`.
3. As the owner, mark the database as prepared for this harness on this
   endpoint, where `<endpoint>` is the branch's compute id:

   ```sql
   COMMENT ON DATABASE edenforge_test IS
     'edenforge-qa-disposable:rapid-dream-09531232:<endpoint>:historical-p2';
   ```

4. Write `.env.historical-p2.local` with `EDENFORGE_QA_PROJECT_ID`,
   `EDENFORGE_P2_DISPOSABLE_COMPUTE`, the paired owner and runtime
   `EDENFORGE_TEST_*_DATABASE_URL` values for `edenforge_test`, and the three
   checkout paths `EDENFORGE_P2_BASELINE_CHECKOUT`,
   `EDENFORGE_P2_BRIDGE_CHECKOUT` and `EDENFORGE_P2_R20_CHECKOUT`.

```powershell
pnpm test:historical-p2
```

Delete the branch after the run.

The `strategy-requests-p3` and `strategy-requests-p4` suites use the same
protection before they provision anything. Their branches are migrated with the
current journal and need the same marker with their own harness name,
`strategy-p3` or `strategy-p4`, and their own compute variable,
`EDENFORGE_P3_DISPOSABLE_COMPUTE` or `EDENFORGE_P4_DISPOSABLE_COMPUTE`.

## What the guard checks

A hostname that matches the operator's compute id only proves that two strings
agree, so isolation does not rest on it. `scripts/disposable-qa/guard.ts`
refuses unless the declared project is exactly `rapid-dream-09531232` and the
compute is not a persistent endpoint; the server itself then has to report that
project and endpoint through `neon.project_id` and `neon.endpoint_id`; and
`edenforge_test` has to carry the marker above for this endpoint and this
harness. A persistent QA resource, a branch prepared for another harness, or a
branch another session created for its own work is refused even though it sits
in the same project. The only statement the check runs is a read.
`tests/disposable-qa-guard.test.ts` covers every refusal without a database.

## The one adaptation, and its provenance

At the baseline the suite pins the literal proxy host `c-15`, which existed only
in the original project `icy-silence-96249265`. That project reached its
storage quota, so the literal rejects every host EdenForge-QA can offer. The
launcher writes `tests/strategy-requests-p2.historical.integration.ts` beside
the pinned suite, replacing `\.c-15\.us-east-1` with `\.c-[0-9]+\.us-east-1` and
nothing else, runs it, and removes it afterwards. It refuses if a file already
exists at that path, so it never overwrites or deletes a file it did not
create. The pinned suite is never modified.

## Current-release coverage stays separate

That the current journal still denies the runtime this primitive is asserted by
`pnpm db:verify`, which reads the effective ACL, and by
`tests/strategy-requests-p4.integration.ts`, which proves a direct call is
refused and writes nothing while the receipted `strategy_proposal_command`
keeps working.

## What the fixture covers

The fixture creates synthetic databases, takes fenced template copies of its test sources, and checks the restored contents. It deletes the synthetic original during the activation-provenance rehearsal. It generates temporary backup and keyring material in memory and writes the signed custody record to a temporary directory. The fixture drops its named databases and removes the temporary directory. Delete the disposable Neon branch after the run.

The foundation owns the requester command receipts, receipt pruning, and the recovery-generation check that runs before receipt lookup. Within the current generation, a duplicate create can return its retained result or `request-exists` after pruning. An unchanged command from a pre-restore generation is rejected as `stale-generation` before either outcome.

Contributor enrollment is internal to the proposal submission primitive. Submission locks the request, checks the request and contributor limits, and commits enrollment, quota and the proposal together. Duplicate proposal IDs and stale generations are rejected without a second debit. P4 still owns contributor command receipts and their original-result replay semantics, editing, withdrawal commands, and client-facing validation and status integration. The withdrawal fixtures exercise tombstone recovery only.

Ordinary requester reads exclude hidden or blocked proposals. The bounded requester-only moderation read lets the owner inspect those rows and use the existing restore command. Restoration clears a proposal's hide flag. A separate account block continues to suppress the proposal until unblock. The contributor status lookup returns the same `not-shown` value for either cause. The public request resolver contains no proposal or moderation metadata.

The expiry trigger and explicit command checks enforce the window on the runtime and on direct owner writes, including status-only reopen. Its exemption requires the migration owner login, the restore markers and a capability-4 target in actual `restore-blocked` state. This preserves expired rows during authenticated recovery. The integrated test exercises all of these paths.
