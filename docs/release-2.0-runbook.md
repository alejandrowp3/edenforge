# EdenForge 2.0 — Production release runbook

Application SHA approved for release: `b0cf78a3ebc114394a700262e18cc399812f009f`. Status 2026-12-08: preflight, rollback-compatibility evidence and the isolated clone rehearsal (section 10) are complete; **the live Production source was only read, never written, paused or fenced**. Every step in section 4 needs the owner's explicit authorization. Release decisions: in-place migration, existing Production database preserved, Team Sharing enabled after the smoke tests, Discord disabled, artwork publication a separate decision (section 7).

## 1. Facts (read-only, 2026-12-08)

| Item                    | Observed                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authoritative source    | Neon project `icy-silence-96249265`, branch `production` (`br-nameless-lake-bb4tcjua`), endpoint `ep-winter-silence-bbjm78g3`, database `neondb`                                                                                                             |
| Journal                 | 10 applied (0000–0009). Pending 0010 `team_sharing_foundation`, 0011 `team_sharing_primitives`, 0012 `team_sharing_recovery_v3`. All additive (new tables, a write guard, constraint and policy changes on the new tables only)                              |
| Data                    | 1 account, 1 owned form, 6 Collection links, 0 teams, 5 team-deletion markers, control `ready`                                                                                                                                                               |
| Production variables    | Present: Auth base URL, cookie secret, origin, `EDENFORGE_DATABASE_URL`, `NEON_AUTH_DISCORD_ENABLED`, `EDENFORGE_CLOUD_TEAMS_DEVELOPMENT`. **Absent:** `EDENFORGE_TEAM_SHARING_DEVELOPMENT`, `EDENFORGE_TEAM_SHARE_KEYRING` (Sharing stays closed on deploy) |
| Google OAuth            | Dedicated Production client; localhost and email/password off; one trusted origin `https://edenforge.vercel.app`; one Google account. Completed login evidence: the v0.3.5 record in `production-release.md`. Unchanged by this release                      |
| Rollback deployment     | `dpl_9VL66bFhm1JzswEQXN3td1S6rZeC` (`14e6beb`), aliased to `edenforge.vercel.app`                                                                                                                                                                            |
| Writers                 | `/api/account`, `/api/auth/*`, `/api/collection`, `/api/shares`, `/api/shares/resolve`, `/api/team-shares`, `/api/team-shares/resolve`, `/api/teams`, `/auth/complete`; operator `db:*` scripts. No cron, queue or drain                                     |
| Existing recovery files | One pair from 2026-12-04, taken before any user existed. Not a usable cut                                                                                                                                                                                    |
| Tooling constraint      | On the current Production schema and on 0012, `ledger` without a fence is refused (`requires a fenced ledger`). **A ledger can only be produced by fencing, so it must come from an isolated clone, never from the live source**                             |
| Not readable            | Production flag and origin values are hidden secrets; they are verified by behavior, not decrypted                                                                                                                                                           |

## 2. Recovery principles

- **The live Production source is never fenced.** `fence-ledger` is run only on disposable clones. A fenced database cannot reopen; the database enforces it (`A fenced recovery source cannot reopen`, seen in the rollback test). Never reopen one by hand: delete the clone.
- **Isolated recovery rehearsal** = clone, backup, fenced ledger, restore into a separate target, canonical comparison. **Permanent source retirement** = fencing the live source and repointing the application. This release does only the first.
- The cut is **authoritative** only while writers stay paused. Pause stays on until the gates in 4.G pass.
- Credentials and the backup key are used only in the owner's terminal, through `scripts/backup-key.ps1 run`. Nothing is printed, pasted or stored in Git, Vercel or chat. Only digests and counts are recorded.

## 3. Verification definitions

- **Quiet database** (used before each cut): with the direct owner URL, three samples 20 s apart show no `edenforge_runtime` session in `active` or `idle in transaction`, no held advisory lock, and identical write counters (`pg_stat_user_tables` inserts+updates+deletes summed over the `edenforge` schema). Combined with at least 300 s since the pause was verified (function timeout is 300 s).
- **Canonical digest** `D(db)`: in one `REPEATABLE READ READ ONLY` transaction, for each table `edenforge.<t>` compute `md5(string_agg(row_to_json(t)::text, E'\n' order by <primary key>))` and the row count. Tables: `collection_forms`, `identity_progress`, `collection_revisions`, `collection_shares` (including `token_digest`, `expires_at`, `revoked_at`), `account_deletions`, `teams` (revision and payload), `team_deletions`, `team_receipts`, `team_receipt_counts`, plus after 0010 `team_shares`, `team_share_receipts`, `team_share_receipt_counts`. Also the journal hashes and the control row (`state`, `generation`, `source_id`). Comparing counts alone is not accepted.
- **Expected restore differences**, confirmed by the 2026-12-08 rehearsal and only these: (1) the control row (new generation, new source id, Cloud Teams `disabled`); (2) `team_receipts` and `team_receipt_counts` are emptied by design (`team-recovery.ts`: generation rotation rejects every old command, so old receipts are not carried). Everything else, including `collection_forms`, `collection_revisions`, `collection_shares` (tokens, expiry, `revoked_at`), `team_deletions`, `teams`, `identity_progress`, the catalog and the first ten journal hashes, must match entry by entry. After 0012 read the control row from `edenforge.cloud_team_control_backing`: the `cloud_team_control` view refuses ad-hoc reads (`Use compatible Team Sharing maintenance tools`).

## 4. Executable sequence

Owner terminal, from clean checkouts: `PINNED` = `2c00177` (previous tooling) and `CAND` = `b0cf78a`. Both with `pnpm install --frozen-lockfile`, Node 24, pnpm 10.

**P. Before the window** (no live effect)

- P1. In `CAND`: lint, typecheck, `pnpm test`, `pnpm catalog:verify`, `pnpm build`. Confirm the rollback alias still serves `dpl_9VL66…`.
- P2. Confirm a second copy of the backup key in the password manager and the DPAPI file in `%USERPROFILE%\.edenforge`. Choose an independent storage location for encrypted artifacts (see 6).
- P3. Create the pause rule disabled (`--no-enable`) and review it. Confirm Neon branch quota for two short-lived clones.

**A. Pause and cut** (authorization needed)

- A1. Enable the temporary firewall rule denying `POST, PUT, PATCH, DELETE` on `/api/`; publish. Test each writer path above from outside: each must return the edge denial, not the application. If any reaches the application, abort and unpause.
- A2. Quiet database check (3). Wait at least 300 s. Record time.
- A3. Compute `D0` on the live source. Record digests and journal.
- A4. Create clone **C1** as a Neon branch of `production` after A2. Compute `D(C1)`; it must equal `D0` entry by entry, including the control row. Compute `D0` again on the live source; it must still equal the first.

**B. v2 recovery evidence** (from the clone only)

- B1. With `PINNED`: `backup` from C1 to a new file, then `fence-ledger` from C1 (exact clone host). C1 is now permanently fenced and disposable.
- B2. Target **T1**: a new database on the C1 branch, created by the owner, migrated to 0009 and seeded with `PINNED`, with its own control UUID. Restore the pair into T1 with `PINNED`. Compute `D(T1)`; it must equal `D0` except for the expected differences (3). Wrong key and a modified ledger byte must both be refused (run once).
- B3. Delete T1 and C1. Compute `D0` on the live source again; unchanged.

**C. Migration** (live source, `CAND`, gates closed)

- C1. **Failure after this step begins never reopens writes automatically.** Writes stay paused until the runtime and schema pair is confirmed: journal count, control row, `D0` equality of pre-existing tables, and a deployment that is known compatible (the previous one is compatible with 0010–0012, section 6). Only then unpause, by an explicit owner decision.
- C1 (continued). `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:verify` with both URLs. Required: journal 13; pre-existing tables identical to `D0`; new tables empty; control `ready` with the same generation and source id; verification passes. Anything else: abort (4 abort conditions). Migrations are not reverted.

**D. v3 recovery evidence (gate before reopening writes)**

- D1. Create clone **C2** of the migrated live source after a new quiet check; `D(C2)` must equal the post-migration live digest.
- D2. With `CAND`: `backup`, then `fence-ledger` from C2.
- D3. Target **T2**: a new database on the C2 branch, migrated to 0012 and seeded. Restore the pair into T2. `D(T2)` must equal the live digest (new tables empty), with only the expected differences. Wrong key and modified ledger refused.
- D4. Store both pairs (v2 and v3), record SHA-256 of each file, copy to the independent location and compare hashes. Delete T2 and C2.

**G. Gate to continue**: A1–D4 all passed, two copies of every artifact with matching hashes, the key second copy confirmed, live digest still equal to the post-migration record. Otherwise stay paused (section 5).

**E. Deploy** (separate authorization, see 8)

- E1. Staged production deploy of the exact SHA without taking traffic.
- E2. Verify id, SHA `b0cf78a`, state READY, then read-only checks on the deployment URL with `vercel curl`: `/`, `/teams`, anonymous `/api/collection` and `/api/teams` return 401, `/api/team-shares/resolve` closed.
- E3. Promote. Writers are still paused; repeat the read-only checks on `edenforge.vercel.app`.

**F. Reopen and smoke**

- F1. Disable the pause rule and publish. Synthetic Google account: Guest catalog and teams; record a form and reload; create, edit, duplicate and delete a Cloud team; Collection link create, anonymous open, revoke; sign-out invalidates the old token; failed callback ends on `/?auth=error`; 30 minutes without console errors or 5xx. Delete the synthetic account with the documented purge.
- F2. **Enable Team Sharing after F1 passes.** In the owner's terminal generate a versioned keyring (`{"current":1,"keys":{"1":"<32 random bytes, base64url>"}}`); store a copy in the password manager; set `EDENFORGE_TEAM_SHARE_KEYRING` and `EDENFORGE_TEAM_SHARING_DEVELOPMENT=1` as sensitive Production variables; redeploy the same SHA with the same staged procedure (E1–E3). Smoke: publish from Guest and from Cloud, resolve anonymously in a private window, revoke, copy into the library, 404 after revoke. Then repeat B and D steps once with a fresh clone (fenced ledger from the clone) to prove recovery with live Sharing data.
- F3. Remove temporary rules, restore the Ignored Build Step if it was changed (8), delete any remaining clone, record the final digests and the SHA.

`pnpm db:verify` needs the pooled runtime URL (role `edenforge_runtime`) of the target; run it with the owner's runtime credential. The rehearsal could not run it because that password is not available outside Production.

## 5. Abort conditions and rollback actions

| Condition                                                     | Action                                                                                                                                                                              |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 pause not holding, A2 not quiet, `D(C1)` differs from `D0` | Unpause, delete clone, nothing changed                                                                                                                                              |
| B2 restore differs or accepts a wrong key or modified ledger  | Unpause, delete clones, do not migrate                                                                                                                                              |
| C1 migration or verification fails                            | Stay paused. Migrations are additive and are not reverted. Investigate on a new clone; unpause only if the verified live digest equals `D0` and the previous deployment still works |
| D3 restore differs, key copy or independent copy missing      | Stay paused. Do not deploy. Fix evidence first                                                                                                                                      |
| E2 or E3 fails (id, SHA, read-only checks)                    | Do not promote, or `vercel rollback` to `dpl_9VL66bFhm1JzswEQXN3td1S6rZeC`; keep the pause                                                                                          |
| F1 or F2 smoke fails, errors rise                             | If caused by Sharing: remove the two Sharing variables and redeploy. Otherwise `vercel rollback` to `dpl_9VL66…` and keep writes allowed (the old runtime is compatible, 6)         |
| Data corruption, or digests no longer match the record        | Pause, restore the newest verified pair into a new branch with the matching tooling, repoint application and Auth. This is source retirement and needs separate owner approval      |

## 6. Rollback compatibility result and custody

**Previous Cloud Teams runtime on schema 0012 — closed.** `tests/cloud-teams-rollback.integration.ts` ran the approved previous checkout (`2c00177`, same server code as `14e6beb`) against a disposable Development database migrated through 0012, with synthetic data, and passed. Run it with `EDENFORGE_HISTORICAL_CHECKOUT` set to that checkout and the Development env file.

- Old runtime read, create, edit, duplicate, delete and exact-retry all work after 0012; a stale revision is still refused; deletion markers are written.
- A published Team Sharing link is unaffected by old-runtime edits and by deleting every team (shares are independent snapshots).
- With the control state `disabled`, `restore-blocked` or `fenced`, the old runtime refuses reads and writes and nothing is written. It refuses through a failed account check rather than the clean 503, which is still fail-closed.
- Old operator tools (`purge-account`, `backup`) are refused on the migrated schema, so they cannot skip Team Sharing data.
- A fenced source cannot be reopened.

Conclusion: rollback of the application to `dpl_9VL66…` after 0012 is safe for Collection and Cloud Teams. The old build has no Team Sharing routes, so published links stop resolving while it runs; their rows are retained. Do not run old operator tools while rolled back.

**Custody.** The key never leaves the DPAPI file and one password-manager entry; artifacts are AES-256-GCM files kept apart from it. After each pair: record SHA-256, copy to an independent location (separate account or device from the one holding the key), compare hashes. Retain 30 days, with the pair that proved restoration kept until the next verified pair. A restore proof is a recorded digest comparison, not a file existing.

**Operations after release.** The former daily `db:ledger` cadence no longer applies to the 2.0 schema and was replaced in `production-release.md` section 2 and `cloud-release.md`: clone, consistency proof when needed, backup, fenced ledger from the clone, restore check, hashes and independent copy, delete the clone. `db:ledger` is valid only for a database without Cloud Teams.

## 7. Artwork (historical pre-release plan; published 2026-12-08, see sections 11 and 12)

- 332 forms; 325 have thumbnail, card and artwork WebP (975 files, 83,160,648 bytes) in the ignored `research/generated/release/artwork-manifest.json`. Seven forms keep the crest fallback: `asellus, darunis, erina, gustave, mazrika-as, polka, rasz`.
- Recorded permission for all 325: `Unverified; private local development only`, credit `Another Tier; original rights holder unverified`. No redistribution approval exists. `docs/design-system.md` forbids shipping such art. Publication stays blocked until written permission is recorded.
- Plan when authorized: public Blob store, keys `<form-id>[.card|.artwork].webp`, no overwrite, long cache; `NEXT_PUBLIC_ARTWORK_BASE_URL`; catalog `portrait.assetKey = <form id>` with the manifest `revision` (URL carries `?v=<revision>`); credit shown with each portrait; kill switches `NEXT_PUBLIC_ARTWORK_DISABLED=true` (global) and `portrait.disabled` (per form).

## 8. Production deployment restriction

**Cause, confirmed** (owner viewed Settings, Build and Deployment, and the project API returns the same): Ignored Build Step, behavior Custom, command `[ "$VERCEL_ENV" != "preview" ]`. Exit 0 skips the build, so every Git deployment with `VERCEL_ENV` other than `preview` ends CANCELED. Preview builds proceed. The setting is **not changed**.

Procedure that keeps the restriction until authorized:

1. **Path A, no setting change (try first).** From a clean checkout of exactly `b0cf78a`: `vercel deploy --prod --skip-domain`. This is a CLI deployment of the project's Production environment that takes no traffic. Whether the Ignored Build Step is evaluated for CLI deployments is not stated in the documentation retrieved, so this is attempted and its result recorded. A CANCELED result changes nothing and serves no traffic. Check id, SHA in the deployment metadata, READY, then `vercel promote` after E2.
2. **Path B, only if A is canceled and the owner authorizes it.** Replace the command for the window only with
   `[ "$VERCEL_ENV" != "preview" ] && [ "$VERCEL_GIT_COMMIT_SHA" != "b0cf78a3ebc114394a700262e18cc399812f009f" ]`
   by `vercel project update edenforge --ignore-command '<command>'`. Every Production Git deployment except that exact SHA is still skipped, and Preview is unaffected. Trigger the build of that SHA (redeploy of the canceled deployment of `b0cf78a`), then verify the deployment SHA.
3. **Restore.** After the deploy, set the command back to `[ "$VERCEL_ENV" != "preview" ]` and read the project setting back to confirm it matches byte for byte. Do the same after the F2 redeploy.
4. Do not merge anything to `main` between P1 and the deploy: the approved SHA must remain the head, and later commits are canceled by the restriction anyway.

## 9. What genuinely needed Alejandro (historical; all completed except item 3, see section 12)

1. Authorize the window, the Production clones, the pause rule and the staged deploy (and Path B only if A fails).
2. Run A2–D4 in the owner's terminal: direct owner URL, clone URLs and the key stay out of chat.
3. Confirm the second key copy and choose the independent artifact location.
4. Provide the Production keyring generation at F2 (owner terminal) and confirm the exact moment to enable Sharing.
5. Artwork: record permission, or keep the fallbacks (separate decision).

## 10. Rehearsal record, 2026-12-08 (private clones, nothing live changed)

Clones were Neon branches of `production` (point-in-time, copy-on-write). Live traffic was **not paused**, so equality was proven against the same-moment live digest, not under the authoritative cut. The live source was read-only throughout and its digest was unchanged at the end.

| Check                                                                                      | Result                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clone identity, C1 (branch of production, own endpoint)                                    | 13 of 13 digests equal to live `D0` (counts and md5 per table, control row, journal)                                                                                         |
| v2 backup and fenced ledger from C1 (previous tooling `2c00177`)                           | written; only C1 fenced                                                                                                                                                      |
| Restore into T1 (migrated to 0009, seeded)                                                 | restored; all tables equal to `D0` except the three expected differences (section 3)                                                                                         |
| Wrong key / modified ledger on an empty T1b                                                | both refused (AES-GCM authentication); T1b stayed empty in `restore-blocked`                                                                                                 |
| Migration of a clone to 0012 (candidate tooling)                                           | journal 13, first ten hashes unchanged, pre-existing tables identical to `D0`, new tables empty, control `ready` with the same source id and generation, seed changed 0 rows |
| v3 backup and fenced ledger from a clone of the migrated clone                             | written; only that clone fenced                                                                                                                                              |
| Restore v3 into T2 (migrated to 0012)                                                      | restored; equal to the migrated clone except control and receipts; Cloud Teams `disabled`; deletion markers (5) and revoked/active shares (6) identical                      |
| Wrong key / modified ledger on T2b                                                         | both refused; T2b empty                                                                                                                                                      |
| Previous runtime on 0012 (`cloud-teams-rollback.integration.ts`), current v3 recovery test | both pass (Development, synthetic data)                                                                                                                                      |
| Cleanup                                                                                    | all three clone branches and their databases deleted; branches left: `production`, `development`; endpoints left: the two originals                                          |

Not verified: `db:verify` on the migrated clone (runtime-role password unavailable), live pause rule, behavior under real concurrent traffic. Encrypted rehearsal pairs (v2, v3) remain in `%USERPROFILE%.edenforgeackups
ehearsal-20261208` for review; they come from a non-authoritative cut and are not release artifacts.

## 11. Live release record (2026-12-08)

**Deployed**: `ca650d3e09894c48b988461e16265db8b8ac6038`, built from `git archive` of that commit (CLI uploads from the worktree omitted `public/data/characters.v1.json` because of `.vercelignore` negations). Final live deployment `dpl_H3TSvB2xUjk5drSE4UsZWzWYa3yB` (Team Sharing enabled); `dpl_CxQX6agUKCcAcK4HyGo6WYvZc4CB` is the same SHA without Team Sharing; `dpl_9VL66bFhm1JzswEQXN3td1S6rZeC` (14e6beb) is the older rollback target and is compatible with schema 0012, but published share links do not resolve on it. Deployed file hashes match the commit blobs (catalog, portrait source, `teams.ts`, migration 0012).

**Write pauses**: window 1 (migration) 21:35:38Z to 21:51:42Z, about 16 minutes. Window 2 (post-Sharing authoritative cut) about 6.5 minutes. Both through the "Release 2.0 write pause" rule (edge denial `x-vercel-mitigated: deny` on POST to `/api/*`); rule disabled afterwards and kept as a disabled rule.

**Migrations**: 0010 to 0012 applied in place; journal 13; control `ready`; runtime-role verification through the Neon role connection; Discord untouched.

**Smoke (Production, real Google sign-in, temporary records `SMOKE-2.0 temp`)**: sign-in and session; Cloud Collection record, persistence after reload, unrecord; Cloud team create, edit (place a form), duplicate, delete; Team Sharing publish (7 days), anonymous open in an isolated context, copy into Cloud teams, revoke, anonymous open then shows "This page has been closed"; sign-out returns 401 on `/api/collection`. No console errors. Not exercised in this pass: Collection link create/open/revoke (6 existing `collection_shares` rows were left untouched), failed-callback redirect. Retained by design: team deletion receipts, the revoked `team_shares` row (it keeps the closed state), receipts.

**Post-Sharing recovery checkpoint**: quiet database (three samples 20 s apart, no `edenforge_runtime` session, no advisory lock, write counter constant at 997) and more than 300 s after the pause. Live `D0` computed, clone created, `D(clone)` equal to `D0` entry by entry (counts and md5 for 14 tables, journal, control), live `D0` recomputed and unchanged (same md5, same write counter). v3 backup and fenced ledger from the clone only (live source never fenced). Restore into a new migrated and seeded database on the clone branch: equal to `D0` for every table except the control row (new generation and source id, `disabled`) and the four receipt tables (`team_receipts`, `team_receipt_counts`, `team_share_receipts`, `team_share_receipt_counts`), which a v3 restore deliberately leaves empty (`sharing-recovery.ts`). `team_shares` (1 row), `team_deletions` (8), `collection_*`, `identity_progress`, catalog and the 13 journal hashes matched. Wrong-key and modified-ledger refusals were proven in the rehearsal with identical recovery code (`scripts/recovery.ts`, `src/server/db`, `drizzle/` unchanged between `b0cf78a` and `ca650d3`).

**Artifacts (SHA-256 prefix)**: `v2-cut` 8c6719f8ae97b94c / f60625e8bf07cb4b; `v3-postmigration` 0d7127df949aa905 / dc27ad021d8705f9; `v3-postsharing` backup a5193b449b386dfd, ledger 760a2acb38dec765. Each file exists in `%USERPROFILE%\.edenforge\backups\release-20261208\` and in the private Blob store `edenforge-recovery-vault` under `release-20261208/`; remote hashes verified by reading them back. **Open**: a second copy of the backup key in the owner's password manager (`backup-key.ps1 reveal`, in the owner's own terminal); until then the encrypted artifacts cannot be recovered if the DPAPI key file is lost.

**Cleanup**: all clone branches and restore databases deleted; branches left `production` and `development`. Ignored Build Step is byte for byte `[ "$VERCEL_ENV" != "preview" ]` (it was never changed). The merge of `main` created a Git Production deployment that the Ignored Build Step cancelled, as designed.

**Integration**: PR 20 squash-merged `release/2.0-artwork` into `main` as `bbb6fd1`; tree `3f5890f` equals the tree of `ca650d3`. Known deviation: GitHub's squash commit used the owner's primary e-mail instead of the GitHub noreply address. `main` history was not rewritten; see section 12 for the controls applied afterwards.

**Artwork risk**: images originate from a fan database and the original game art rights are unverified; publication is an owner decision, not a licence. Takedown: `NEXT_PUBLIC_ARTWORK_DISABLED=true`, per-form `portrait.disabled`, or delete the blobs.

## 12. Final state and known limitations (repository closure, 2026-12-08)

**Release state.** EdenForge 2.0 is accepted as released. Live: `dpl_H3TSvB2xUjk5drSE4UsZWzWYa3yB`, SHA `ca650d3e09894c48b988461e16265db8b8ac6038`, `main` tree `3f5890f` (identical). The Preview-only restriction (Ignored Build Step `[ "$VERCEL_ENV" != "preview" ]`) is in force and was not changed at any point: the CLI deployments used for the release do not evaluate it (Path A in section 8 worked; Path B was never needed), and the Git deployment created by merging into `main` was cancelled by it.

**Limitations that remain, stated exactly.**

1. **Discord is deferred.** `NEON_AUTH_DISCORD_ENABLED=false`; nothing about Discord was changed in 2.0.
2. **Third-party artwork rights are unverified.** The 325 portraits come from a fan database (Another Tier) that hosts art whose original rights holder is unverified. Publication is an owner decision recorded on 2026-12-08, not a licence; no redistribution permission was obtained. Seven forms keep the crest fallback. Takedown: `NEXT_PUBLIC_ARTWORK_DISABLED=true`, per-form `portrait.disabled`, or deleting the blobs.
3. **Independent custody of the backup key is pending owner confirmation.** The key exists only in the DPAPI file on the operator machine. Until the owner stores a second copy in a password manager (`scripts/backup-key.ps1 reveal`, own terminal, never through an assistant), every encrypted artifact is unrecoverable if that file is lost. The artifacts themselves have two verified copies (local and the private vault store).
4. **Not included in the final Production smoke:** Collection link create, anonymous open and revoke (the six existing links were untouched), and the failed OAuth callback redirect to `/?auth=error`. The repository has automated coverage for both (integration and browser tests), but neither was exercised against the final Production deployment.
5. Not measured: behavior under real concurrent traffic, and a 30-minute post-release observation window with no console errors or 5xx (Vercel reported no runtime errors in the periods checked).
6. The second write-pause cut was proven consistent only for that moment; a later checkpoint needs its own proof (section 3).

**Repository controls.**

- Author and committer identity for this repository is the verified GitHub noreply address (local `user.email`; the global git identity of the operator machine is not changed). Web merges must set the merge author explicitly, for example `gh pr merge --squash --author-email <id>+<login>@users.noreply.github.com`, because GitHub's squash commit otherwise uses the account's primary address.
- GitHub e-mail privacy stays enabled. `main` history is not rewritten and no force-push is used.
- Never in Git: `.env*`, the backup key or DPAPI file, encrypted backups and ledgers (`%USERPROFILE%\.edenforge`), `research/`, `.playwright-cli/`, share tokens, session material, player data. This record contains only SHA-256 prefixes and digests.
