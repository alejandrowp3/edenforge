# Codex task P2 — Compatibility, recovery v4 and schema foundation (no API, no UI)

Read first: `docs/strategy-requests-technical-plan.md` (§3, §3.1, §3.2, §4, §6, §7, §8, §9, §12, §14 P2a/P2b, §18), `docs/strategy-requests-discovery.md` (§14), `docs/release-2.0-runbook.md`, `AGENTS.md`. Do not reopen the 2.0 audit; do not change `Team` or `PublicTeam` schemas.

Deliver **two PRs, stacked in this order** (plan §20). In **Development** they can be developed and tested together; P2a does not have to be deployed first. In **Production** the bridge runtime (P2a) must be deployed and soaked before migration `0013` (P2b) is applied; merging P2b never applies it.

## PR P2a — Bridge runtime and recovery v4 tooling

Goal: a runtime and tooling that work on capability 3 **and** 4 with Strategy Requests disabled (plan §12), so a rollback target always exists.

Scope

1. One exported capability constant set (accepts 3 and 4) replacing literal `3` in the write guard assertions, Team Sharing service, purge and recovery code; unknown capabilities still fail closed without writing.
2. Purge lists and post-delete verification for the new tables when capability is 4 (tables listed in plan §3), including `strategy_request_deletions` tombstones; behavior identical with the feature disabled.
3. Recovery v4 code (plan §9): backup, canonical digest, fenced ledger with exact-cut inventory, verification that never repairs, signature label `edenforge-fenced-recovery-v4:`, v3 artifacts still readable, receipts (`strategy_commands`) excluded.
4. Activation marker handling and the restore decision table of plan §9.2; `strategy-requests activate` and `rotate-after-restore` commands (disabled when capability is 3).

Acceptance (F1, F2, F3)

- RB against S3 and S4 passes existing Collection, Cloud Teams, Team Sharing, copy and account-deletion suites unchanged.
- The shipped 2.0 runtime against S4 fails closed and writes nothing (extend `cloud-teams-rollback.integration.ts`).
- Restore table of §9.2: v3 pair into non-activated capability-4 target succeeds with empty request tables; v3 pair into activated target refused; mixed pair refused; v4 pair into capability 3 refused.
- Tampered ledger or backup, or any inventory mismatch (deleted, withdrawn, replaced link, closed, hidden, blocked) aborts and leaves an empty `restore-blocked` target.
- No historical or incremental ledger semantics introduced.

## PR P2b — Schema `0013` and token recoverability

Scope

1. `drizzle/0013_*.sql`: tables of plan §3 incl. `strategy_request_contributors`, `strategy_request_deletions`, `strategy_commands`, `strategy_command_counts`, `strategy_write_budget`; RLS enabled and forced; `recovery_owner` policy; column grants; indexes; resolver; contributor-enrollment function; expiry trigger (runtime role only); capability 3 → 4 in one guarded transaction with the `0012` eligibility checks. `src/server/db/schema.ts` updated.
2. `src/server/strategy-requests/crypto.ts`: `deriveRequestToken`, token digest, review MAC with new labels (plan §4).
3. Rehearsal record using a disposable Neon branch (never print secrets or keys).

Acceptance

- Token recoverability (plan §9.4): re-derived token equal after restore; after Replace link; with rotated keyring; with old key missing.
- F4: create → edit → refresh → replace link → retry create returns the original stored result; same command id with different input conflicts; replay after receipt expiry returns `request-exists`; 50 concurrent identical commands apply once; receipt inventory bounded; quota counted once; restore empties receipts.
- F5: 20 concurrent first proposals from 5 accounts yield handles exactly 1..5; one row per contributor under concurrency; handles stable across proposals, alias change, withdrawal, block, unblock and restore; never reused after purge; `db:verify` checks `next_handle > max(handle)`.
- F6: extension on day 89 gives total lifetime over 90 days; any `expires_at` more than 90 days ahead is refused by the database trigger even when the service is bypassed; shortening refused; Reopen of an expired closed request requires a window; an expired request restores and reads as expired.
- Cross-account RLS matrix over every new table and function; purge verification.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm db:verify`, `pnpm test:db`, `pnpm test:deletion`, `pnpm test:recovery`, and a clone rehearsal of both restore classes (pre- and post-activation).

## Additional acceptance (plan §19)

- Activation provenance immutable and signed; no restore can clear or forge it.
- `rotate-after-restore` invalidates older-cut tokens, re-derives new ones, required before writers or the flag on an older-cut target.
- Command replay across restoration is safe (`request-exists`, idempotent target-state commands, `command-expired`).
- Functional rollback: RB serves Collection, Cloud Team Builder and Team Sharing end to end on S4/S4A with request rows; R2.0 fail-closed is not rollback evidence.
- Expiry enforcement verified through the SECURITY DEFINER command functions and as the owner role outside recovery, not by `current_user`.

## Exclusions (both PRs)

No routes, services, UI, flag wiring beyond the capability guards, Production change or migration run on Production. Numeric limits are provisional named constants.

## Evidence for review

PR comment with command output, the rehearsal record and the compatibility matrix results.
