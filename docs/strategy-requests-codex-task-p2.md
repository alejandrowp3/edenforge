# Codex task P2 — Foundation: schema and recovery v4 (no API, no UI)

Read first: `docs/strategy-requests-technical-plan.md` (§3, §4, §7, §8, §9, §12, §14 P2), `docs/strategy-requests-discovery.md`, `docs/release-2.0-runbook.md`, `AGENTS.md`.

## Goal

Prove the two riskiest assumptions before any API or UI exists: recovery v4 covers the new tables, and a request link can be re-derived after a restore.

## Scope

1. Migration `drizzle/0013_*.sql`: tables `strategy_requests`, `strategy_proposals`, `strategy_request_blocks`, `strategy_write_budget` (plan §3), RLS enabled and forced, `recovery_owner` policy, column-level grants, indexes, constraints, `SECURITY DEFINER` resolver `resolve_strategy_request(token_digest)`, and capability 3 → 4 in one guarded transaction (same eligibility checks as `0012`). Update `src/server/db/schema.ts`; replace literal `3` with one exported capability constant.
2. `src/server/strategy-requests/crypto.ts`: `deriveRequestToken` and token digest with the new label (plan §4), plus review MAC with a new label.
3. Recovery v4: backup, restore, canonical digest and fenced ledger (plan §9.1), v3 artifacts still restorable, v4 refused by a v3 runtime.
4. Purge: add the tables to both purge implementations, post-delete verification and tests.

## Exclusions

No routes, services, UI, feature-flag wiring, Production change, or edit to the `Team` or `PublicTeam` schemas. Do not run the migration on Production. Numeric limits are provisional named constants.

## Acceptance

- Token recoverability: create row, back up, restore into a disposable Neon branch, same token re-derived and digest resolves; also with rotated keyring and with the old key missing (plan §9.3).
- Ledger prevents reopening a closed request, resurrecting a deleted one, restoring a replaced link, unhiding or un-withdrawing.
- Cross-account RLS matrix over every new table and function.
- Previous runtime fails closed at capability 4 and tolerates the tables (rollback test).
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm db:verify`, `pnpm test:db`, `pnpm test:deletion`, `pnpm test:recovery`.

## Evidence for review

PR comment with command output and a clone rehearsal record. Use a disposable Neon branch only; never print secrets or keys.
