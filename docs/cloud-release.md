# Cloud release operations

## Before enabling Cloud Mode

1. In a disposable branch restored from **development**, verify the schema, a synthetic collection and a hosted share. Rehearse rollback to the guest-only release while leaving the database schema in place. Verify the guest catalog and local copy, then return to the candidate and check the same cloud revision. The project's six-hour Neon history window is short-term recovery. Keep an encrypted backup with a documented retention period and test restoring it separately. Replay the deletion ledger (see Backup, restore and rollback) before exposing restored data.
2. Verify the production branch, direct endpoint and database separately from development. Set the migration owner's `EDENFORGE_MIGRATION_DATABASE_URL` only in the operator session. Confirm a recoverable backup, run `pnpm db:migrate` in order, then `pnpm db:seed`, then `pnpm db:verify` with both URLs set. Check runtime grants and RLS with the separate pooled `EDENFORGE_DATABASE_URL`. Keep the direct secret out of the deployment. For application rollback, the guest-only release can run with the additive migrations left in place. Avoid rolling back to a cloud build that predates the deletion fence while a deletion is in progress.
3. Build and run with production `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` and the exact HTTPS `NEON_AUTH_APP_ORIGIN`. Use the pooled runtime URL. Verify Google with an authorized account, including the actual callback, trusted origin, HTTPS cookie attributes, refresh, switch, logout and revocation. Leave `NEON_AUTH_DISCORD_ENABLED=false` until Discord has been configured and verified.
4. Check application 5xx, resolver 429s and Neon compute, storage and egress during rollout. Error events should contain a fixed operation name and status only. Keep URLs containing fragments, headers, database errors and player payloads out of telemetry. If error or traffic budgets are exceeded, tighten the route-specific edge rule, temporarily block resolution at the edge, or roll the application back to guest-only while investigating.

## Public resolver budget

Vercel documents one fixed-window rate-limit rule per Hobby project with IP and JA4 counting keys and one million included allowed requests. On the actual project, verify availability, remaining rule capacity and the plan cap. Before hosted links go public, configure that rule for `POST /api/shares/resolve`, starting at 30 requests per 60 seconds per IP, and verify HTTP 429 on a disposable deployment. The service also limits each warm instance to 30 requests per identified IP and 240 total per minute. Local environments use a shared local bucket. The in-process response is 429 with `Retry-After: 60`. Instance limits reset on restart and do not combine across instances. The edge IP rule shares counters across instances but does not create an aggregate Neon budget across different IPs. Use platform usage and the Neon dashboard to detect rising lookup volume. Verified token lookups still consume a database connection and indexed read. Check [Vercel rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) and [Neon plan limits](https://neon.com/docs/introduction/plans) before launch.

## Account deletion

Users ask by private Reddit message to the owner (see Contact channel below). There is no fixed identity-verification procedure yet: the operator has to be satisfied that the request comes from the account's holder (a Reddit name alone does not show that, and no password, cookie or sign-in code is ever asked for), then identifies the exact Auth user ID and verifies that the direct database and Auth branch match.

1. Run `pnpm db:purge-account <auth-user-id> <direct-database-host> <database-name>` with the migration owner. The transaction fences new application requests, removes the account's shares, collection and revision, and leaves a one-way digest of the account ID to block stale sessions.
2. Run `neon neon-auth user delete <auth-user-id> --project-id <project-id> --branch <branch-id>` under the operator's scoped Neon CLI login. This provider step is separate from the application transaction. If it fails, the fence remains active and rerunning the application purge is safe. Use [Neon's managed user deletion](https://neon.com/docs/cli/neon-auth#user-delete) to finish the identity step. An already absent identity satisfies it after verification.
3. Verify that old hosted links return the generic unavailable response and existing sessions cannot access private endpoints. Previously downloaded exports, legacy self-contained links, guest copies and visitor copies remain outside the operator's control. Encrypted backups and Neon restore history can still contain older rows until their retention expires. Protect restores while replaying the deletion ledger. After each deletion or link revocation of concern, run `pnpm db:ledger` and store the new ledger with the backups.

## Contact channel

During the public beta the only public contact channel is a Reddit message to the owner's own account, set in `src/features/policy/contact.ts` (`ownerReddit`) and printed on `/contact` and `/credits`. The site does not link to the project repository. No subreddit is a support service. A dedicated email address and a Discord community may be added later.

1. Reddit delivers these as chats. The owner checks that the account accepts chat requests from people it does not know, and looks for them.
2. After deployment, open `/contact` and confirm that the profile link opens the owner's profile and the message link addresses that account.
3. Set `/privacy` as the privacy policy link on the Google OAuth consent screen, if it is not set already.

### Taking back a team that was sent without an account

A guest changes or takes back their team from the browser they used. Someone who cleared it has only this channel, and only the owner can act for them. Ask what the team says, and change nothing unless exactly one team matches: a guest name (`Guest 4F2A`) is not proof, because the requester sees it too. The message and the team stay out of the operations record.

1. Ask them to open **Report or contact** at the bottom of the request's page and send the reference it shows. `db:find-request` turns it into the request id; find the team in `edenforge.strategy_proposals` by `request_id`, `alias` and `state='active'`.
2. Connected as the database owner, in one transaction, check that the update reports one row before committing:

```sql
begin;
set local edenforge.maintenance_capability = 'strategy-requests-v4';
update edenforge.strategy_proposals
  set state='withdrawn', content='{"version":1,"withdrawn":true}'::jsonb, revision=revision+1, updated_at=now()
  where id='<proposal id>' and request_id='<request id>' and state='active';
commit;
```

`pnpm test:strategy-p4` runs the same statement. Copies that the requester saved stay theirs.

## Development regressions

Requires `.env.auth-development.local` and `.env.neon-development.local` (development Auth and the `edenforge_test` database; both git-ignored). From the repository root:

1. `node tests/browser/serve.mjs 3241 --build` builds with development Auth and starts the candidate on a localhost port. Auth variables are read at build time, so a build without them disables Cloud Mode. Stop only the process you started.
2. `node --env-file=.env.neon-development.local tests/browser/prepare-sessions.mjs` creates four random synthetic accounts and owner-only storage states in `.playwright-cli/`.
3. `node tests/browser/run.mjs <script> http://localhost:3241`, where `<script>` is `reviewed-revisions`, `pending-cloud`, `progression-and-privacy` or `account-transition`. The runner opens one named session, loads the matching state, runs the script and closes only that session. A failing script prints its error and exits 1.

Scripts read the origin from the page and refuse non-local hosts. Synthetic accounts remain in the development Auth branch; remove them with the managed user deletion procedure below.

## Neon Auth identity deletion check

`tests/sharing-api.integration.ts` performs the managed Auth deletion only when `EDENFORGE_TEST_NEON_PROJECT_ID` and `EDENFORGE_TEST_NEON_PROFILE` are set. The operator first signs in with `npx neonctl@9.13.0 auth --profile <name>`, then runs the test with both variables. Without them the test skips that step and says so.

## Edge rule for the public resolver

Rule, verified 2026-12-04 on a disposable Hobby project (`edenforge-ratelimit-test`, since removed) with the Vercel CLI. Prepare it disabled on the live project, review it, then enable it; do not create it without the owner's approval:

```
vercel firewall rules add "Resolve share links" --no-enable   --condition '{"type":"path","op":"eq","value":"/api/shares/resolve"}'   --condition '{"type":"method","op":"eq","value":"POST"}'   --action rate_limit --rate-limit-window 60 --rate-limit-requests 30   --rate-limit-keys ip --rate-limit-algo fixed_window --yes
vercel firewall publish --yes
```

Use the default `rate_limit` action. A `deny` follow-up action returns 403, not 429.

Observed on the disposable deployment: with no rule, 34 serial POSTs all reached the function (503, no database there) and the in-process limiter never answered 429. After publishing, requests 1–30 of a window reached the function and request 31 onward returned HTTP 429 with `x-vercel-mitigated: deny` and the body `{"error":{"code":"429","message":"Too Many Requests",...}}`. That body and header come from the edge; the application's own 429 has a different body and `Retry-After: 60`. The edge response carried no `Retry-After`. `GET` on the same path returned 405 and `POST /api/shares` was unaffected, so the rule is scoped to the route and method. The count held exactly across requests, so it is shared across instances. Hobby accepted the rule; remaining plan capacity beyond one rule is not tested. The in-process limiter stays as a backstop. Distributed traffic from many IPs still reaches Neon, so keep watching lookup volume. The live project's firewall is unchanged and still has no custom rules.

## Monitoring without paid drains

Use the Vercel dashboard and `vercel logs --level error` (or the Logs page) filtered for these fixed events: `edenforge.collection.read_unavailable`, `edenforge.collection.write_unconfirmed` and `edenforge.shares.resolve_unavailable`. Revision conflicts are visible as 409 responses and uncertain commits as write_unconfirmed. Resolver 429s appear in the firewall and request logs. Neon compute, storage and egress are read in the Neon console. Alerting is not automated on the free plan: check these daily during the first week, and ask before adding a paid drain or alert integration.

## Open release gates

- Create and publish the resolver rule above on the live project after owner approval, then confirm one 429 at the edge.
- Google OAuth passed on the development preview (below). The production client and the production-origin smoke test remain.
- Production migration and seed on the real production branch, using the procedure above, followed by `pnpm db:verify`.
- A retained encrypted backup with a documented retention period and key custody, taken before the first real user.
- Manual daily monitoring during the first week, or approval for automated alerting.

## Backup, restore and rollback

> **Applies to databases without Cloud Teams only.** On the 2.0 schema (migrations 0005 to 0012) `pnpm db:ledger` on the live source is not the recovery procedure: use clone, `backup`, `fence-ledger` from the clone and a verified restore as described in `release-2.0-runbook.md` and `production-release.md` section 2. Never fence the live Production source.

Neon's six-hour history and branches are short-term recovery, not a backup. For a retained backup, with `EDENFORGE_MIGRATION_DATABASE_URL` set to the direct owner URL and `EDENFORGE_BACKUP_KEY` set to 32 random bytes in base64 (for example `openssl rand -base64 32`):

1. `pnpm db:backup <file>` reads every player table in one read-only repeatable-read transaction, so the file is a consistent snapshot, and writes AES-256-GCM ciphertext.
2. `pnpm db:ledger <file>` writes a signed ledger: one-way digests of deleted accounts and the IDs of every link that is active now. It holds no player data. Revoked links are pruned from the live table after 64 records per account, so the ledger lists what is alive rather than what was revoked.
3. `pnpm db:restore <backup> <ledger>` needs both files and an empty, migrated and seeded database. It validates the ledger (schema, HMAC signature with the backup key, not future-dated, not older than the backup) before touching data, then does everything in one transaction: load, purge and tombstone deleted accounts, revoke every restored link that is not active in the ledger, and verify. Any failure rolls the database back to empty, so partial data is never visible.

The application backup does **not** include managed Auth identities or the catalog. Identities live in Neon Auth and are recovered through Neon (branch restore or the provider). After restoring data into a different branch, point the application and Auth at consistent branches and replay the current ledger.

## Operator link revocation and request lookup

Two operator commands, run as the migration owner on the direct host. Neither has a web route, a grant or a migration.

```
pnpm db:revoke-link <collection|team> <share-id | report-reference> <direct-host> <database>
pnpm db:find-request <report-reference> <direct-host> <database>
```

**Revoking one Collection or Team link** without purging its owner's account:

1. The link is named by its share id or by the report reference the Contact page shows (`team-…`, `collection-…`). The command never accepts a link or a token: anything else is refused before it connects, and the refusal does not repeat the argument. That does not undo a mistake: a pasted link is already in shell history and may have been visible in the process list, so treat it as disclosed to that machine and clear it from history.
2. The command identifies the link in a read-only transaction and shows its share id, state (active or expired), creation and expiry times and a 12-character account mark, then explains what revocation does. No transaction or lock is held while it waits.
3. Type the share id shown to confirm. Anything else, an empty line or end of input cancels, and nothing changes.
4. The revocation runs in a new transaction with the same locks as the account purge (recovery fence, the owner's account, the team link). It checks that the share id still names the same link, with the same owner and token digest, and refuses with `link-changed` otherwise, so a reference cannot end up revoking a different link. It sets the revocation and changes nothing else: other links, the account, teams, collections and copies other players already saved stay as they are. An expired link is revoked too while its record exists. Revocation is irreversible.
5. It prints one line to keep in the private operations record, with the reason. Then take a checkpoint.

| Exit | Meaning                                                                                                                                             |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | revoked, or already revoked (the original time is kept and shown; no confirmation is asked)                                                         |
| 1    | refused: invalid argument, wrong host or database, wrong role, isolation, installation state, or `link-changed`                                     |
| 2    | not found. A pruned link, a purged account's link and a mistyped id or reference look the same. This is not evidence that such a link never existed |
| 3    | cancelled at the confirmation                                                                                                                       |

The output never contains a token, a complete token digest, an account id or any content. The account mark is the first 12 characters of the account digest: it is pseudonymous, not anonymous, because it is stable for the account and can be compared against a known account. Keep it, and the record line, in the private operations record only.

It runs only while the installation is `ready` or `disabled`; it is refused in `restore-blocked` and `fenced`.

**Reapplying revocations after a restore.** v4 gives no durable record of operator actions: a revocation made after the restored cut is not in it, and the link is live again in the restored installation (both resolvers already serve links in `disabled`). Before the restored installation is exposed, and after `rotate-after-restore` when an older cut was restored, rerun `db:revoke-link` for every revocation in the operations record made after that cut, by share id, with the same typed confirmation. There is no bulk or unconfirmed mode. A revocation that was never recorded cannot be reapplied; R9 does not close that gap. The rehearsal `pnpm test:operator-revoke-recovery` demonstrates both the gap and the reapplication on disposable databases.

**Finding a Strategy Request by report reference.** `db:find-request` takes `request-…` (or the bare digest) and prints the request id and its status (open, closed or expired), in one read-only transaction, in any installation state. Exit 0 found, 1 refused, 2 not found. A deleted request, a replaced link and a mistyped reference all read as not found: a replaced link's earlier reference is not kept. It changes nothing and is not authority to act; a takedown remains a separate decision with `pnpm db:takedown-request <request-id> <close|delete>`.

Keep a fresh ledger: export one after every account deletion (on the 2.0 schema, take a new clone checkpoint instead). A deletion or revocation that happened after the newest stored ledger is not known to a disaster restore, so repeat it by hand from the operator log. Never expose a restored database before the restore command succeeds. Links created after the backup are lost by design.

Keep keys and files out of Git, Vercel and chat, with a documented retention period. The same ledger replay applies to a Neon branch restored from history.

Application rollback: the guest-only v0.2.0 release uses no database or Auth, so the additive migrations stay in place and the cloud data is not touched.

`pnpm test:recovery` checks ledger validation, backup authentication and, against a disposable migrated database (`EDENFORGE_RECOVERY_TEST_DATABASE_URL` plus `EDENFORGE_RECOVERY_TEST_CONFIRM=disposable`; it empties the player tables), the snapshot isolation level, refusal of non-empty targets, full rollback after an injected failure, and that a deleted account and a pruned link stay dead.

### Evidence from the 2026-12-04 rehearsal (development resources only)

- Restore branch `edenforge-restore-b75de80f`: parent `development`, point in time 15:16:34Z, five migrations, 322 forms, 211 identities, synthetic collections and shares, one deletion tombstone. It expires on its own at 17:17Z.
- Migration rehearsal on a disposable branch of the empty production schema: five migrations applied with the direct owner role, `db:seed` changed 211 identities and 322 forms, the second seed changed nothing, and `pnpm db:verify` passed with the pooled runtime role. It checks row-level security, runtime and PUBLIC privileges, resolver permissions and an empty-account view. The branch was deleted afterwards. Production was not touched.
- Restore rehearsal: a development backup was encrypted (no player identifiers appear in the file), a wrong key was rejected, and the restore into an empty migrated database succeeded. Without the ledger a purged account and a revoked link came back; with the ledger the account stayed purged with its tombstone, the revoked link stayed revoked and the unrelated link stayed active.
- Rollback rehearsal: after recording a synthetic cloud account at revision 7, the candidate was stopped and a build of the `v0.2.0` tag started on the same origin. It served the catalog and guest app, exposed no cloud API, and kept a guest ownership change across reloads. Returning to the candidate showed revision 7 with the same collection digest, and the guest copy survived both switches.

### Account deletion evidence

`tests/sharing-api.integration.ts` with the Neon CLI profile set ran the full lifecycle on synthetic accounts: app purge, repeat purge, managed Neon Auth user deletion, old session rejected with 401, hosted link unavailable, other account unaffected. `pnpm test:deletion` races 12 concurrent writes and share creations against the purge for four rounds and asserts no row survives, later requests are rejected, the other account is untouched and a repeat purge is safe. With the tombstone check removed it fails, so the test detects a broken fence.

## Platform administrators (A1-R)

Not released: migration `0016` has not been applied to Production. The read-only `/admin` page answers 404 to everyone until the steps below are done.

**Release sequence.** Each step needs its own approval, in this order:

1. Fresh backup of Production.
2. Apply migration `0016` as the migration owner; run `db:verify` from the new checkout.
3. Set a password for `edenforge_admin`, out of band.
4. Add `EDENFORGE_ADMIN_DATABASE_URL` to the Vercel Production environment only (not Preview or Development).
5. Deploy.
6. Check `/admin` is a 404 signed out, and signed in with the owner's account before any grant.
7. `db:admin grant` for the owner's account.
8. Smoke test with that account: the overview loads, figures are plausible, Refresh works, sign-out returns the 404.

Rollback: revoke the grant or remove the variable and redeploy. An older build has no `/admin` route and the database objects are inert.

```text
pnpm db:admin grant  <account-id> <direct-host> <database>
pnpm db:admin revoke <account-id> <direct-host> <database>
pnpm db:admin list   <direct-host> <database>
```

- These are the only way an administrator is created or removed. Run them as the migration owner on a trusted machine. Nothing grants automatically, and grants do not expire.
- The account id is the Neon Auth user id the owner reads from their own signed-in session. Email is never used.
- The `edenforge_admin` login is created by the migration without a password. Set one out of band; the application variable is `EDENFORGE_ADMIN_DATABASE_URL` (pooled host, that user).
- `db:admin` is refused while the installation is `fenced` or `restore-blocked`. Administration itself is refused in every state except `ready`.

**Emergency stop.** Revoke the grant, then `ALTER ROLE edenforge_admin NOLOGIN`, terminate that role's backends, and reset its password. A password change alone ends no session. A statement that already passed the authority check completes; it is a read-only count.

**Restoring into a target.** An application-level v4 restore is refused if the target holds any administrator record, live or revoked. Use a freshly migrated and seeded target and grant nothing on it before the restore. No tool removes the records; emptying the table is a separate, deliberate owner action. The database enforces this as well, so the restore command of a checkout from before migration `0016` is refused on such a target too.

**After a restore.** A v4 restore leaves the administrators list empty: grant again by hand after accepting the installation. A provider point-in-time restore is not covered by that refusal: it brings back the list as it was, so before that database receives traffic run `db:admin list`, revoke anything not currently intended, and reset the `edenforge_admin` password.

## Google OAuth verification (development branch)

Source: Neon's "set up OAuth" guide. Values for the development Auth branch:

- Authorized redirect URI: `https://ep-round-water-bbcg0p0g.neonauth.c-15.us-east-1.aws.neon.tech/edenforge_test/auth/callback/google`. This is `{NEON_AUTH_BASE_URL}/callback/google` and is not the app's own URL.
- Authorized JavaScript origins: the HTTPS preview origin, and `https://ep-round-water-bbcg0p0g.neonauth.c-15.us-east-1.aws.neon.tech` if Google requires it.
- Neon trusted domain: the exact HTTPS preview origin. Wildcards cannot safely match `*.vercel.app`, so use one fixed preview alias.
- Credentials: the owner enters the client ID and secret directly in the Neon Console (Branch → Settings → Auth → OAuth providers) or with `neon neon-auth oauth-provider add --provider-id google ...` in their own terminal. Never paste them into chat, Git or Vercel.
- Keep the consent screen's Testing status limited to named test users until the production-origin smoke test passes. Keep `NEON_AUTH_DISCORD_ENABLED=false`.

After that, verify on the preview: state validation (a tampered `state` fails), callback lands on `/auth/complete` and then `/`, the session cookie is `Secure` and `HttpOnly`, reload restores the session, switching accounts replaces it, sign-out revokes it server-side, and a failed callback ends on `/?auth=error`.

### Evidence: Google OAuth on the development preview (2026-12-04)

Preview `https://edenforge-dev.vercel.app` (development Auth branch, `edenforge_test` database, Discord disabled), real Google account, visible Playwright session:

- Callback: Google returned through the Neon callback to `/`; the session was established and `/api/auth/session` returned the account. The Google redirect URI was the Neon `/callback/google` URL.
- Cookies: `__Secure-neon-auth.session_token` and `__Secure-neon-auth.local.session_data` on the app host were Secure, HttpOnly, SameSite=Lax.
- Persistence: a reload kept the session; a temporary form saved to the cloud (revision 0 to 2) and survived a reload. The guest copy in the browser was untouched while signed in, and the migration dialog was dismissed with "Keep cloud collection".
- Account switching: replacing the session cookie with a synthetic second account made the server resolve to that account at once, even with the old session-data cookie present; the already-open tab showed "Session expired" instead of acting as the new account. The second account stayed at revision 0 and the first kept revision 2.
- Sign-out and revocation: sign-out returned 200 and cleared the cookies. Replaying the old token afterwards gave no account on the app, 401 on `/api/collection` and `null` from Neon Auth itself. The guest copy remained.
- Re-login: signing in again restored the same account and data.
- Failed callbacks: a tampered state at the Neon callback gave `error=state_mismatch` (Neon's own 404 page) and no session; `/auth/complete` with a bogus verifier or an external `callbackURL` landed on `/?auth=error` with the friendly notice and stayed on the app origin.
- Console and network: no console errors; the only 4xx responses were the two deliberate state-mismatch calls.
- Not exercised: a real consent denial at Google, and a second real Google account. The temporary progression was removed afterwards, leaving the account's cloud collection empty at revision 3. It had no data before the test.

## Operational backlog

- Validate direct maintenance credentials and recovery tooling before pausing Production writes.
- Automate encrypted backup and isolated restoration verification where practical, preserving operator review and fail-closed recovery.
- Keep release verification queries compatible with the deployed schema and its current recovery tools.
- Reduce manual owner involvement in secure credential and backup handling where practical.
- Agree on concrete completion criteria before independent review.
