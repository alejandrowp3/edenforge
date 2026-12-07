# Recovery capability spike

Experimental evidence for [PR #10](https://github.com/alejandrowp3/edenforge/pull/10). No production migration or Team Sharing implementation is included. Overall status: **PARTIALLY VERIFIED**; Increment A remains **NO-GO**. Checkpoint 1 is accepted with the rollback limitation below. Checkpoint 2 covers maintenance and role boundaries; Checkpoint 3 covers transition and concurrency.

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
| Old operations concurrent with install, backup artifact after transition, multi-transaction restore, fencing race, lock order/deadlocks | NOT RUN | F11-02 and F11-08 are explicitly reserved for the next checkpoint. No guarantee is claimed. | 3 |

Earlier R1 and R2 reports are historical; this table supersedes their case statuses. RLS-only was rejected because the Neon owner bypasses it. No alternative is approved for production.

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
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/cleanup-check.mjs
```

Set `NEON_AUTH_COOKIE_SECRET` to a random development-only value for data-fixture probes. For the runtime checkpoint also set `EDENFORGE_TEST_AUTH_URL` to the verified development Auth endpoint and `EDENFORGE_SPIKE_RUNTIME_CHECKOUT` to a clean checkout at the approved SHA. It uses localhost port 3341, creates two synthetic Auth users and deletes those exact IDs with matching synthetic names and emails. It needs permission to delete those users; never use production Auth. CLI probes capture process output privately, check exact exit and expected diagnostic, and suppress it because database errors may expose secrets.
