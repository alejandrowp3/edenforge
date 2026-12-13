# EdenForge v2.2 — R9: operator revocation of one sharing link (implementation contract)

Status: 2026-12-13 (owner decisions on the open points applied; citations rechecked against `872cf0414ebfd60cbd0f856c55d9bfc914ee8522`). Contract only. Nothing implemented, no database touched. Source read at `origin/main` `872cf04`. It is a separate operational increment: its own worktree and PR, not part of A0, and never rehearsed against Production.

Owner decision R9: a narrow operator-only command that irreversibly revokes one Collection Sharing (`/s`) or Team Sharing (`/t`) link.

## 1. Command

```
pnpm db:revoke-link <collection|team> <share-id | report-reference> <direct-host> <database>
```

- Runs through `scripts/database.ts` beside `purge-account` and `takedown-request`, with `EDENFORGE_MIGRATION_DATABASE_URL` only (direct host, migration owner, trusted machine). No web route, no runtime-role path, no new grant, no migration.
- The last two arguments must equal the host and database in the URL, exactly as the two existing commands require (`scripts/database.ts:41-42, 58-59`).
- New module `src/server/sharing/operator-revoke.ts` with a pure argument parser in its own file (the `takedown-target.ts` pattern) so the parser is unit-testable without a database.

## 2. Identifying the link

| Accepted input   | Form                                                                                                                             | Source                                                                                                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Share id         | UUID                                                                                                                             | The `id` column of `collection_shares` / `team_shares`. Stable for the life of the row.                                                                                                                                                   |
| Report reference | `collection-<64 lowercase hex>` or `team-<64 lowercase hex>` as the Contact page shows it (A0, Draft PR #47), or the bare 64 hex | The hex is the SHA-256 of the link token, which is exactly the stored `token_digest` for both features (`shares.ts:31-32`, `team-sharing/crypto.ts:86-90`). A prefixed reference whose kind differs from the feature argument is refused. |

- **The command never takes a raw token or a URL on the command line**, so none reaches shell history, process listings or logs. Anything that is not a UUID or 64 hex characters is refused before a connection opens.
- A reference cannot open the link: resolvers hash the presented token, and a 32-character random or HMAC-derived token cannot be recovered from its digest.
- A reporter obtains a reference from the shared page itself: A0 (Draft PR #47) computes it in the browser and shows it on the Contact page, so the link is never sent to the owner.
- **No `--from-link` option** (owner decision). The command has no input path for a token or a link. If someone sends a link anyway, the operator does not paste it into this command; they ask for the reference instead.
- A digest prefix is not accepted. Ambiguity must be impossible.

## 3. Transaction (one, READ COMMITTED)

Same shape as `takedownStrategyRequest` (`strategy-requests/takedown.ts:25-83`) and `purgeTeamSharingAccount` (`team-sharing/purge.ts:34-65`):

1. Refuse unless `transaction_isolation` is `read committed`.
2. `pg_advisory_xact_lock_shared(teamFenceLock)` (983042).
3. Read `cloud_team_control_backing`: require schema and recovery capability 4, state `ready` or `disabled`, `current_user = session_user`, and that the caller owns the control table. Otherwise `revoke-unavailable`.
4. `set_config('edenforge.maintenance_capability','strategy-requests-v4', true)`. Without it the write is refused: `recovery_write_guard` reads the `cloud_team_control` view (`0013:105`), whose filter raises for a non-runtime session unless that setting is present (`0013:92-95`). The guard's own capability check (`0013:106-110`) applies only in `restore-blocked`.
5. Look up the row by id or digest; read `user_id` (and `token_digest` for a team link). Not found: outcome `not-found`.
6. `pg_advisory_xact_lock(accountLock(owner))` **exclusive**. Every player command and the team resolver hold this lock shared (`collection.ts:45-47`, `service.ts:70, 444`), so the owner's own commands either commit first or start afterwards.
7. Team links only: `pg_advisory_xact_lock(hashtextextended(token_digest, 983048))`, the lock the owner's revoke and the resolver take (`service.ts:347, 447`).
8. Re-read the row `FOR UPDATE`; if the owner changed or the row vanished (pruned or purged between steps 5 and 6), fail with `link-changed` and change nothing.
9. `UPDATE … SET revoked_at = clock_timestamp() WHERE id = … AND revoked_at IS NULL`.
10. Verify in the same transaction that `revoked_at IS NOT NULL`; otherwise `revoke-incomplete`.

Lock order is fence, account, item: identical to purge and takedown, so no new deadlock pair is introduced. The collection resolver takes no owner lock and is one statement; a resolve already executing may complete once. That window is accepted, as in the spike (section 6, concurrency).

## 4. Semantics

| Property       | Contract                                                                                                                                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Effect         | Sets `revoked_at`, the same column the owner's revoke sets. Both resolvers already return the generic unavailable response for a revoked link. No new state, no new column.                                                                                     |
| Irreversible   | There is no un-revoke anywhere in the product and this adds none. The command prints that before asking for a typed confirmation of the share id.                                                                                                               |
| Expired link   | **Decided: may be revoked while its record still exists** (`revoked_at` set). The owner's revoke refuses expired links; the operator's does not, so an expiry that is later extended by a restore of older data cannot reopen it.                               |
| Idempotent     | Outcomes: `revoked`, `already-revoked`, `not-found`. A repeat run changes nothing and reports `already-revoked` with the original time.                                                                                                                         |
| Missing record | `not-found` is its own outcome with a non-zero exit code. It is never reported as a revocation, and the operations record says "not found", not "revoked". A pruned or purged link and a mistyped reference cannot be told apart and are reported the same way. |
| Scope          | One row. No other link, account, team, collection, copy or receipt is touched. Copies already saved by viewers ("Save to my teams", guest copies) are independent rows and stay.                                                                                |
| Not covered    | Legacy self-contained `/s` links carry the snapshot in the URL fragment and have no server row: there is nothing to revoke. Strategy Request links stay with `db:takedown-request`. The account can publish again: that is a sanction question (A3).            |

Owner-side behaviour to verify at implementation, not assumed here:

- Collection: the owner's later revoke of that link returns 404 "Active share link unavailable." (`shares.ts:64-68`). Confirm the Published links list shows it as Revoked after refresh.
- Team: the owner's later revoke finds `revoked_at` already set, returns `share-unavailable` 404 and writes no receipt (`service.ts:349-354`). A replay of the owner's original **create** command finds no active share and also returns `share-unavailable` (`service.ts:305-310`), so it cannot re-derive the token. Confirm both in an integration test and confirm the client shows the link as revoked rather than an error loop.
- Retention pruning deletes the oldest inactive link once an account holds 64 (`shares.ts:154-159`, `service.ts:387`). A pruned revoked link is gone, not reopened; `not-found` on a later run is the expected outcome.

## 5. Recovery behaviour (v4, as it is)

- `revoked_at` is in tables already inside the cut and the ledger records active link ids (`sharing-recovery.ts:745-746`). A restore revokes every restored link the ledger does not list as active (`:1139-1141`).
- **A revocation is durable across a restore only if a verified checkpoint was taken after it.** Procedure: after each operator revocation, take a new cut (cut-issue, isolated clone, backup, fenced ledger, `checkpoint`).
- **Older-cut limitation, unchanged by this increment:** if the restored cut predates the revocation, the link comes back active. Rotation after an older-cut restore replaces Strategy Request digests only; "Team Sharing and Collection still have their existing older-cut limitations" (`docs/strategy-requests-recovery.md:13`). Therefore (owner decision: revocations after a selected older cut **must be reconciled before public access resumes**): before a restored installation is exposed, every operator revocation recorded after the selected cut must be re-run against the restored database. The command is idempotent, so re-running the whole list is safe. This applies equally to a latest-cut restore when a revocation happened after that cut.
- The command needs state `ready` or `disabled`, so re-application happens after a latest-cut restore directly, and after an older-cut restore once rotation has cleared `restore-blocked`, while the installation is still isolated from traffic (`docs/strategy-requests-recovery.md:11`).

## 6. Evidence the operator keeps

v4 has no audit table and this contract does not pretend otherwise. **There is no durable, tamper-evident audit guarantee.** What exists:

- The command prints one line: UTC time, feature, share id, outcome, and the first 12 hex characters of the account digest. It never prints a token, a full token digest, the account id, or any snapshot or team content.
- The operator appends that line, plus the reason and the report it answers, to the independent operations record kept outside the database (the same record `strategy-requests-recovery.md:9` requires before reopening a restored installation). That record is the only source for re-application after a restore. If it is lost, revocations after the last checkpoint cannot be reconstructed.
- When capability 5 ships, operator revocations become audit rows; nothing in this command blocks that.

## 7. Tests (focused)

- Parser: accepts UUID and 64-hex; refuses URLs, tokens, prefixes, uppercase hex, wrong feature.
- Integration, disposable database only (existing `.env.p4.local` guard): revoke active, expired, already revoked, unknown; resolver returns unavailable afterwards; a second account's links untouched; refusal as runtime role, under REPEATABLE READ, and in states other than `ready`/`disabled`.
- Race: operator revoke against concurrent owner revoke, owner create-replay, resolver, "Save to my teams" import and account purge. No deadlock; final state revoked or purged.
- Recovery: revoke, checkpoint, restore: stays revoked. Revoke after the cut, restore: link is active, re-run: revoked.
- Output: assert no token, digest longer than 12 characters or account id appears on stdout or stderr.

## 8. Out of scope

Bulk revocation, revoking by account, any restore or un-revoke, Strategy Request links, web exposure, new tables, grants or migrations, notifying the owner in-app.

## 9. Open points for review

1. Decided: no `--from-link`; references and share ids only.
2. Decided: an expired link may be revoked while its record exists.
3. Specified in section 10: the lookup from a Strategy Request report reference to a request id.

## 10. Strategy Request lookup by report reference (specification)

`db:takedown-request` takes a request id, which a reporter never sees. The shared page gives them a report reference instead (`request-<64 hex>`). This lookup connects the two. It is specified here and is not part of the revocation command.

```
pnpm db:find-request <report-reference> <direct-host> <database>
```

| Property    | Contract                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Who         | Migration owner, direct host, trusted machine, the same host-and-database confirmation as the other operator commands. No web route, no runtime-role path, no grant, no migration                            |
| Input       | `request-<64 lowercase hex>` or the bare 64 hex. A `collection-` or `team-` reference, a UUID, a URL, a token or a prefix is refused before a connection opens                                               |
| Transaction | One, `READ ONLY`, READ COMMITTED. It cannot write, so it needs no fence, account lock or maintenance capability and it is safe in every control state                                                        |
| Query       | One equality match on `strategy_requests.token_digest`, which is the SHA-256 of the request token (`strategy-requests/crypto.ts:30-34`). At most one row. No list, no pattern, no join to content            |
| Output      | One line: the request id and its status (open, closed, expired). **Nothing else**: no owner or account digest, title, description, constraints, videos, snapshot, proposal or token digest                   |
| Not found   | Its own outcome with a non-zero exit code. A deleted request, a mistyped reference and a reference made before the owner replaced the link all look the same. The command says so rather than guessing which |
| Then        | The operator passes the id to `db:takedown-request <id> <close\|delete>`, unchanged. The lookup takes no action on the request                                                                               |

To verify at implementation, not assumed here:

- Whether a link replacement keeps the previous digest anywhere. Replacement rotates the digest (`0015:553-558`); if the old one is not retained, a reference captured before the replacement returns not found, and the report then needs another route (the reporter reopens the current link, if they still can).
- That the status shown matches what the takedown command will find a moment later; the lookup holds no lock, so the two are separate reads and the takedown remains authoritative.
- Output discipline: assert that stdout and stderr contain no digest and nothing beyond the id and status.
