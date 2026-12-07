# Recovery capability spike

Experimental evidence for [PR #10](https://github.com/alejandrowp3/edenforge/pull/10). **CONDITIONALLY VERIFIED — ARCHITECTURAL FEASIBILITY** in the bounded scenarios reviewed through `701b988b78257d0e921996fe3bf0eff8c3d819b0`. The protected view is conditionally selected for Increment A; forced RLS alone was rejected and role/credential separation is the contingency. No production migration or Team Sharing implementation is included. The definitive implementation and v3 artifact admission remain unverified, and release is **NO-GO**. Increment A is subject to the final independent documentation review. Checkpoint 1 is accepted with the rollback limitation below; Checkpoints 2 and 3 cover maintenance, role boundaries and the observed transitions.

## Trust boundary and effective privileges

The direct migration owner is `neondb_owner`; the application connects as pooled `edenforge_runtime`. On the inspected Neon development project the owner has `BYPASSRLS`, is not a superuser, and is a member of the runtime role. Runtime is not an owner member, cannot `SET ROLE` to owner, and has SELECT but no UPDATE on the view and renamed backing control table. PUBLIC has no table/view grants. The provider roles `cloud_admin` (superuser, BYPASSRLS) and `neon_service` (BYPASSRLS) have effective SELECT and UPDATE on both objects; privileged provider and deliberate owner actions are outside the accidental-old-tool threat model.

The unified installer checks `session_user`: runtime can use the existing application path without a marker; an owner session must also set the transaction-local `v3` marker. Other non-owner sessions do not qualify merely by setting it. The marker is not a secret or authentication, and a deliberately privileged owner can modify the schema, access backing objects or set it. No independent credentials for provider service roles were used to impersonate those roles. Both share resolvers are owner `SECURITY DEFINER`, executable by runtime but not PUBLIC, with `search_path=pg_catalog, pg_temp`. The owner-owned invoker guard, legacy guard and triggers have `search_path=pg_catalog`; their EXECUTE privilege is PUBLIC. The fenced-source trigger remains attached to the renamed table. A live runtime regression exercises the resolver and guards, but does not prove every possible execution path.

## Current acceptance matrix

| Case | Status | Evidence and limitation | Checkpoint |
| --- | --- | --- | --- |
| Real v2 backup, fenced ledger, restore and purge positive controls | PASS | `legacy-positive-probe.mjs`: real CLIs, a synthetic collection and two clean v2 databases. | 2 |
| Old backup and ledger against barrier | PASS | `view-probe.mjs`: exact exits and guard diagnostics; no output artifacts. | 2 |
| Old purge of existing populated account | PASS | `view-probe.mjs`: collection, teams, receipts and links; exact exit, separate unchanged-function causal diagnostic, listed-table canonical before/after comparison and no new tombstone. | 2 |
| Old restore with valid artifacts and empty disabled target | PASS | `compatible-probe.mjs`: exact guard diagnostic, canonical target comparison; same artifacts restored by the actual v2 CLI on a compatible target. | 2 |
| Old restore to occupied target | PASS | `compatible-probe.mjs`: valid artifacts against an occupied v2 target produce the expected occupancy rejection and preserve its canonical state; separate from the experimental empty-target case. | 2 |
| Recovery after backup: deletion, revocation, surviving data | PASS | `compatible-probe.mjs`: exact surviving team ID, revision and payload, deleted account and team tombstones, revoked/expired links, backup collection revision and points; later writes are not reconstructed. | 2 |
| Receipt rotation, invalid or unrelated ledger, fenced source | PASS | `compatible-probe.mjs`: receipt and counter tables empty after generation rotation; old commands rejected; malformed and well-formed unrelated-source ledger leave target blocked; fenced source cannot reopen. | 2 |
| Marker, owner/runtime, connections | PASS limited | `view-probe.mjs`: missing, invalid, valid, commit, rollback, SQL error, cancel, persistent connection, two-connection pool, concurrent session, runtime marker and failed owner SET ROLE; provider-role login not impersonated. | 2 |
| Real approved runtime and Auth versus v2 | PASS | `runtime-checkpoint.mjs`: exact SHA `2c00177f60d0919880f85a35e2b54f12ee7298b4`, two development Auth users, Collection, sharing, Teams, revisions and account isolation. | 1; rerun after guard correction |
| Recovery states and disabled gate through real endpoints | PASS limited | `runtime-checkpoint.mjs`: disabled, ready, restore-blocked and fenced reads; Collection writes blocked in last two states. | 1; rerun after guard correction |
| Atomic installer and rollback of failed DDL | PASS limited | `installer-check.mjs`: unified installer, existing advisory lock and rollback; not a concurrency proof. | 1 |
| Team and sharing mutations in blocked recovery states | NOT RUN | Required for integral release validation. | Release gate / F11-11 |
| Rollback between distinct application implementations | NOT RUN | Checkout switch was tested, but both had identical application source. Required for release. | Release gate / F11-11 |
| Production build of final future candidate | NOT RUN | Existing runtime test used Next.js development server; required for release. | Release gate / F11-11 |
| v2 backup before, during and after transition | PASS limited | `legacy-positive-probe.mjs`, `backup-transition.mjs`, `view-probe.mjs`: real CLI and observed database lock waits; one artifact was deliberately held immediately before local write using a test-only Node loader. The tool source was unchanged. | 3 |
| Restore between preparation and artifact load | PASS | `restore-transition.mjs`: real CLI paused at its external read, target was `restore-blocked`, install was rejected, data tables stayed unchanged, and v2 restore subsequently completed. | 3 |
| Old purge / fencing and runtime writes around install | PASS limited | `mutation-transition.mjs`: real v2 CLIs in both relevant lock orders, runtime-role transaction and cancelled purge. `runtime-transition.mjs` adds an authenticated HTTP write from the approved runtime. No deadlock occurred in these bounded schedules. | 3 |
| Versioned v3 artifact admission and transition under untested schedules | NOT RUN | The final v3 format and its fail-closed restore admission do not exist in this spike. Exhaustive schedules and performance under load are not established. | Required implementation / review |

Earlier R1 and R2 reports are historical; this table supersedes their case statuses. RLS-only was rejected because the Neon owner bypasses it. No alternative is approved for production.

## Checkpoint 3: proposed transition contract

The transition point is commit of the one transaction that acquires exclusive recovery lock 983042, locks and verifies the singleton control, renames the backing relation and creates the guarded view. The experimental installer permits only `disabled` or `ready`; missing, invalid, `restore-blocked` and `fenced` controls fail closed. `installer-check.mjs` and `legacy-positive-probe.mjs` observed rejection of restore-blocked and fenced states respectively. A fenced source remains retired; an unresolved restore must be completed or safely abandoned through its compatible recovery procedure before installation.

An old operation that committed before the transition may remain valid within its v2 contract. `backup-transition.mjs` observed an old snapshot holding the old relation while the installer waited, and separately held the unmodified CLI immediately before its local write until after installation committed. The resulting authenticated encrypted artifact still identified itself as v2 with the original source and generation. PostgreSQL cannot revoke that local write: it is not evidence that later capabilities or deletes are represented. Old backup after transition was rejected; a prepared pre-transition query was also rejected after installation. The loader intercepts only the test process's filesystem read/write import; it does not modify the v2 CLI.

`restore-transition.mjs` paused the real v2 restore after it committed `restore-blocked` and before reading artifacts. The installer refused to transition, the target's canonical application tables and generation stayed unchanged, and the released v2 restore completed and retained a tombstone. This schedule never commits a new barrier during unresolved v2 restore. Existing compatible recovery must finish or the target remain blocked; simply setting it to disabled is not a recovery procedure.

`mutation-transition.mjs` observed purge-first, installer-first, fence-first and runtime-transaction-first orders using PostgreSQL lock state, not sleeps as proof. The installer-first case rejected old purge and ledger, accepted a real runtime-role transaction after commit, allowed the experimental v2-format adapter after it waited, and left no partial marker after a cancelled waiting purge. A separate `runtime-transition.mjs` exercised an authenticated HTTP Collection write from approved runtime `2c00177` waiting for install and then succeeding. Observed end-to-end elapsed intervals, including post-release work, were approximately 2.7 s, 7.6 s, 0.8 s and 2.0 s respectively; they are not performance targets or exhaustive deadlock tests. Backup and restore installer intervals were approximately 1.8 s and 0.4 s in their observed runs.

**Mandatory future condition:** v3 artifact creation and restore must bind and check schema capability, artifact version/generation and authoritative deletion evidence in the database-enforced recovery path; an operator-only instruction or a v2 adapter returning a v2 artifact is insufficient. This spike does not implement or verify that final admission rule, so it cannot prove that a future v3 release rejects every incompatible or deceptively labelled artifact. F11-11 release gates also remain open. The experiments support conditional architectural feasibility, not approval of the final implementation.

## Reproduction

Use Node 24 and the committed dependencies. Use only an explicitly verified Neon Development project with no real data in the disposable databases. Supply `EDENFORGE_TEST_MIGRATION_DATABASE_URL` (direct owner) and `EDENFORGE_TEST_DATABASE_URL` (pooled runtime) in a private environment file. Independently set `EDENFORGE_SPIKE_DEV_HOST` and `EDENFORGE_SPIKE_DEV_DATABASE` to the expected development endpoint and source database. The owner must be allowed to create/drop databases. Never point these scripts at production or commit credentials or artifacts. Interrupted executions can require manual cleanup; run the cleanup check.

```powershell
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/rls-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/installer-check.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/legacy-positive-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/view-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/compatible-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/role-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/runtime-checkpoint.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/backup-transition.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/restore-transition.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/mutation-transition.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/runtime-transition.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/cleanup-check.mjs
```

Set `NEON_AUTH_COOKIE_SECRET` to a random development-only value for data-fixture probes. For the runtime checkpoint also set `EDENFORGE_TEST_AUTH_URL` to the verified development Auth endpoint and `EDENFORGE_SPIKE_RUNTIME_CHECKOUT` to a clean checkout at the approved SHA. It uses localhost port 3341, creates two synthetic Auth users and deletes those exact IDs with matching synthetic names and emails. It needs permission to delete those users; never use production Auth. CLI probes capture process output privately, check exact exit and expected diagnostic, and suppress it because database errors may expose secrets.
