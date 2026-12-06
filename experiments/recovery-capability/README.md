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
| v2 purge | PASS on empty database: rejected, no deletion marker. Representative pre/post comparison remains pending. |
| v2 restore | PASS limited: unchanged CLI rejected authentic synthetic backup and ledger; the empty target's control row and selected collection, team and account-deletion counts remained unchanged. Full target-state comparison remains pending. |
| Experimental maintenance adapter | PASS on synthetic collection, surviving/deleted teams, account tombstone, active/revoked/expired Collection links and receipts: backup, ledger, restore, purge and collection revision. Restored generation rotated; old receipts were discarded as in v2 recovery. Not a v3 artifact implementation. |
| Transaction-local marker | PASS: correct marker allowed owner read; missing/incorrect marker rejected; rollback and another concurrently open owner session did not inherit it. Pool reuse and installation races need further testing. |
| Runtime forged marker | PASS limited: runtime could set the parameter but could not update control via view; direct backing UPDATE permission absent. Runtime retains direct backing SELECT. Other paths require testing. |
| Previous runtime, auth, Collection Sharing and Cloud Teams | NOT RUN against the experimental schema. The data-layer recovery exercise is not a substitute for the real application runtime. |
| Recovery fence and application rollback | NOT RUN against the experimental schema. |
| Cleanup | PASS: the cleanup check counted zero databases with these probes' temporary prefixes after the runs. |

Remaining work includes authenticated old-runtime behavior, account isolation, revision conflict handling, deterministic full-state comparison for rejected v2 operations, source-fencing races, RLS and function/trigger dependency inspection, installation concurrency, connection pooling, and tested schema rollback. Treat every untested case as a release blocker for this approach. **Increment A remains NO-GO.**
