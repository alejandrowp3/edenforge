# Recovery capability spike — PARTIALLY VERIFIED

This is an isolated experiment for [PR #10](https://github.com/alejandrowp3/edenforge/pull/10), not a migration, release proposal, or Community Team Sharing implementation. Base: `14e6beb1aec7dd085311f00bd4b0d426417d2c14`. The proposed view is not approved for deployment. All test accounts and records are synthetic.

## Trust boundary and alternatives

Existing v2 maintenance uses the direct migration-owner credential. The application uses the pooled `edenforge_runtime` credential. On the tested Neon development branch the owner is not a superuser but has `BYPASSRLS` and is a runtime-role member; the runtime is not an owner-role member. On the renamed control table, runtime retained `SELECT` but lacked `UPDATE`; it also lacked `UPDATE` on the experimental view. The prototype guard relies on the authenticated PostgreSQL `session_user` and the owner's transaction-local marker; the marker itself is user-settable and is **not authentication**. A privileged owner can set the marker, access the backing object, or alter the schema. The goal is preventing accidental execution of old tools, not defending against an adversarial database owner. Further direct-object and alternate-path testing is needed.

Forced RLS alone fails: the actual owner saw the row with no marker and after rollback. The second candidate renames the control table and puts a guarded view at its old name. This leverages current SQL entry points and existing write triggers, but may alter dependencies, ownership checks, runtime behavior and recovery semantics. A role/ownership separation could provide a different boundary but would require a wider operational and privilege migration, and has not been prototyped. No alternative has yet satisfied the full acceptance matrix.

## Reproduction

Use Node 24, the repository's committed dependencies and **only an explicitly verified disposable Neon development project**. The owner URL must be direct, the runtime URL pooled, and both must identify the same development database. The maintenance owner needs permission to create and drop databases. These probes create and migrate random temporary databases, use synthetic data, and drop the databases in `finally`; interruptions can require operator cleanup. They do not modify the supplied source database. Never point them at production or a shared database.

Provide `EDENFORGE_TEST_MIGRATION_DATABASE_URL` and `EDENFORGE_TEST_DATABASE_URL` through a private environment file. Set `EDENFORGE_SPIKE_DEV_HOST` and `EDENFORGE_SPIKE_DEV_DATABASE` independently to the expected development host and database, and `NEON_AUTH_COOKIE_SECRET` to a random development-only value. Do not commit or log any credentials. Then, from this checkout:

```powershell
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/rls-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/view-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/compatible-probe.mjs
node --env-file=<private-development-env-file> --conditions=react-server experiments/recovery-capability/cleanup-check.mjs
```

`view-probe.mjs` invokes the unchanged v2 CLI at the base revision. `compatible-probe.mjs` wraps current functions to set the marker transaction-locally; it is not a production maintenance implementation. It also invokes the unchanged v2 restore CLI with authentic synthetic v2 artifacts and checks the empty target's control and selected row counts. Do not use this adapter for recovery of real data.

## Sanitized observations

| Scenario | Observed result and limit |
| --- | --- |
| v2 backup, unchanged schema | PASS: real CLI produced an encrypted artifact. |
| v2 backup, experimental view | PASS on an empty synthetic database: CLI rejected, no artifact. |
| v2 fenced ledger | PASS on empty database: rejected, no file, control remained disabled. |
| v2 purge | PASS limited: rejected, with an existing synthetic tombstone unchanged. Representative pre/post comparison remains pending. |
| v2 restore | PASS limited: unchanged CLI rejected authentic synthetic backup and ledger; the empty target's control row and selected collection, team and account-deletion counts remained unchanged. Full target-state comparison remains pending. |
| Experimental maintenance adapter | PASS limited: create records, back up, subsequently delete an account and team, revoke a link, and change surviving collection points. The fenced ledger prevented resurrection, restored the backup's revision and points rather than claiming later writes, preserved active/revoked/expired link behavior, rotated generation and discarded old receipts. A malformed ledger left the target restore-blocked; old-generation commands failed; the fenced source could not reopen. Not a v3 artifact implementation. |
| Transaction-local marker | PASS: correct marker allowed owner read; missing/incorrect marker rejected; rollback and another concurrently open owner session did not inherit it. Pool reuse and installation races need further testing. |
| Runtime forged marker | PASS limited: runtime could set the parameter but could not update control via view; direct backing UPDATE permission absent. Runtime retains direct backing SELECT. Other paths require testing. |
| Previous runtime, auth, Collection Sharing and Cloud Teams | NOT RUN against the experimental schema. The data-layer recovery exercise is not a substitute for the real application runtime. |
| Recovery fence and application rollback | NOT RUN against the experimental schema. |
| Cleanup | PASS: the cleanup check counted zero databases with these probes' temporary prefixes after the runs. |

Remaining work includes authenticated old-runtime behavior, account isolation, revision conflict handling, deterministic full-state comparison for rejected v2 operations, source-fencing races, RLS and function/trigger dependency inspection, installation concurrency, connection pooling, and tested schema rollback. Treat every untested case as a release blocker for this approach. **Increment A remains NO-GO.**

## Adversarial review R1

| Finding | Status and evidence |
| --- | --- |
| F11-01 — false positives | PARTIAL: `cli-harness.mjs` rejects launch errors, timeouts, signals and unexpected status; negative harness controls exercise launch failure and timeout. It checks diagnostic patterns without printing subprocess output. The recovery CLI exposes the capability error; for the intentionally opaque purge CLI, an additional invocation of the unchanged purge function inspects the chained database error. The CLI's masked error cannot independently establish cause. |
| F11-02 — installation | PARTIAL: view probe takes exclusive advisory lock 983042 and performs rename, guard, view and grant in one transaction. An in-flight shared lock prevents its exclusive lock; an injected intermediate failure rolls back the rename. Real concurrent old backup, purge, ledger, application writes, prepared statements, deadlocks and timing remain untested. |
| F11-03 — dependencies and previous runtime | PARTIAL: metadata found the fenced-source trigger remains attached to the renamed table and 16 OID dependencies in this schema. Both share resolvers are owner `SECURITY DEFINER` with `search_path=pg_catalog, pg_temp`; legacy/write guards and fenced trigger are invoker functions with `search_path=pg_catalog`. Runtime has EXECUTE on the inspected functions. The guarded view deliberately distinguishes `session_user` from `current_user`. Runtime execution across all states and inspection of each OID dependency remain untested. |
| F11-04 — recovery after backup | PARTIAL: post-backup account/team deletion, revocation and surviving collection edit are tested as described above; receipt inventory is checked via recovery validation and rotated receipts are absent. Full field-level team/revision checks, incompatible well-formed ledgers and actual application runtime remain untested. |
| F11-05 — positive controls and canonical comparison | PARTIAL: actual v2 backup succeeds and all four old commands reject after installation. Selected application tables, control and tombstones are compared canonically before/after rejection, but the fixture has only a tombstone in those tables. Positive old CLI ledger, purge and restore, representative fully populated comparisons, and occupied restore target are not run. |
| F11-06 — marker lifecycle | PARTIAL: absence, invalid value, valid value, rollback, connection reuse, concurrent session and a runtime write attempt were tested. Cancellation, transaction error, pool reuse beyond the single connection, and all alternative direct-object paths remain untested. |

The only principal allowed to use the marker for maintenance is the authenticated migration owner; a custom setting is not a credential. Runtime retains SELECT on the renamed backing control table, so the view cannot be described as a universal read barrier. The guard is intended to reject accidental old owner tools following the original path, not a deliberate privileged actor. Further safety requires validating dependencies and each access path, not relying on this string marker as authentication.
