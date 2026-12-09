# P2 foundation rehearsal

Run the fixture on a disposable Neon branch descended from Development. Supply that branch's paired owner and runtime URLs through the existing `EDENFORGE_TEST_*_DATABASE_URL` variables, both pointed at `edenforge_test`. Set `EDENFORGE_P2_DISPOSABLE_COMPUTE` to the disposable branch's compute ID. Set `EDENFORGE_P2_BRIDGE_CHECKOUT` to P2a and `EDENFORGE_P2_R20_CHECKOUT` to the clean shipped checkout at `ca650d3e09894c48b988461e16265db8b8ac6038`. Install each checkout's locked dependencies before running.

## Why it runs from a pinned checkout

This audit calls `edenforge.strategy_submit_proposal` directly as the runtime.
Migration `0015` revoked that privilege, so the audit only holds against the
schema P2 shipped, and it must never be migrated with the current journal. The
launcher below refuses any other checkout and any target that is not a verified
disposable EdenForge-QA endpoint, then runs the suite with the baseline as its
working directory, so its journal, application code and database verifier are
the ones P2 shipped.

The baseline is `ae4b76ffed977ae8a88545555ca303d070465498`. It agrees byte for
byte with the `s1b-p2-baseline` tag on `drizzle/`, on the suite and on the
verifier, so either checkout satisfies the guard; what is checked is the schema,
not the commit name.

```powershell
git worktree add --detach ../EdenForge-p2-baseline ae4b76ffed977ae8a88545555ca303d070465498
```

```powershell
pnpm --dir ../EdenForge-p2-baseline install --frozen-lockfile
```

Then write `.env.historical-p2.local` with `EDENFORGE_QA_PROJECT_ID`,
`EDENFORGE_P2_DISPOSABLE_COMPUTE`, the paired `EDENFORGE_TEST_*_DATABASE_URL`
values for `edenforge_test` on the disposable branch, and the three checkout
paths `EDENFORGE_P2_BASELINE_CHECKOUT`, `EDENFORGE_P2_BRIDGE_CHECKOUT` and
`EDENFORGE_P2_R20_CHECKOUT`.

```powershell
pnpm test:historical-p2
```

### The one adaptation, and its provenance

At the baseline the suite pins the literal proxy host `c-15`, which existed
only in `icy-silence-96249265`. That project reached its storage quota and its
disposable branch is gone, so the literal rejects every host EdenForge-QA can
offer. The launcher writes an adapted copy of the suite beside the pinned file,
replacing `\.c-15\.us-east-1` with `\.c-[0-9]+\.us-east-1` and nothing
else, runs that copy, and removes it afterwards. The pinned file is never
modified, and the launcher refuses if tracked files in the baseline differ.

A matching hostname proves only that two strings agree, so isolation does not
rest on it. Before connecting, the guard refuses the original EdenForge project
and its persistent computes by name, requires an explicit QA project id, and
then requires the server itself to report that project and endpoint through
`neon.project_id` and `neon.endpoint_id`. `tests/historical-p2-guard.test.ts`
covers these refusals without a database.

### Current-release coverage stays separate

That the current journal still denies the runtime this primitive is asserted by
`pnpm db:verify`, which reads the effective ACL, and by
`tests/strategy-requests-p4.integration.ts`, which proves a direct call is
refused and writes nothing while the receipted `strategy_proposal_command`
keeps working.

The fixture creates synthetic databases, takes fenced template copies of its test sources, and checks the restored contents. It deletes the synthetic original during the activation-provenance rehearsal. It generates temporary backup and keyring material in memory and writes the signed custody record to a temporary directory. The fixture drops its named databases and removes the temporary directory. Delete the disposable Neon branch after the run.

The foundation owns the requester command receipts, receipt pruning, and the recovery-generation check that runs before receipt lookup. Within the current generation, a duplicate create can return its retained result or `request-exists` after pruning. An unchanged command from a pre-restore generation is rejected as `stale-generation` before either outcome.

Contributor enrollment is internal to the proposal submission primitive. Submission locks the request, checks the request and contributor limits, and commits enrollment, quota and the proposal together. Duplicate proposal IDs and stale generations are rejected without a second debit. P4 still owns contributor command receipts and their original-result replay semantics, editing, withdrawal commands, and client-facing validation and status integration. The withdrawal fixtures exercise tombstone recovery only.

Ordinary requester reads exclude hidden or blocked proposals. The bounded requester-only moderation read lets the owner inspect those rows and use the existing restore command. Restoration clears a proposal's hide flag. A separate account block continues to suppress the proposal until unblock. The contributor status lookup returns the same `not-shown` value for either cause. The public request resolver contains no proposal or moderation metadata.

The expiry trigger and explicit command checks enforce the window on the runtime and on direct owner writes, including status-only reopen. Its exemption requires the migration owner login, the restore markers and a capability-4 target in actual `restore-blocked` state. This preserves expired rows during authenticated recovery. The integrated test exercises all of these paths.
