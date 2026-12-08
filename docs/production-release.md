# Production release plan

The owner approved steps 2 and 3 and the Neon Auth preparation on 2026-12-04; their status is under "Applied so far". Enabling Cloud Mode, the production environment variables and the deploy still need the owner's explicit approval. The operator is the project owner, running commands from a trusted machine. **None of the backup, ledger or monitoring steps are automated.** They are manual routines.

Checks already verified on development resources are in [cloud-release.md](cloud-release.md).

## Applied so far (2026-12-04)

- Resolver rule `Resolve share links` (30 POST requests per 60 seconds per IP, default rate-limit action) is enabled and published on the live `edenforge` project. The live site is still v0.2.0 and has no such route, so the rule was verified by configuration only; its behavior was verified on a disposable project.
- Production database: target confirmed as the `production` branch, database `neondb`, direct endpoint (different host from development) and empty before migration. Five migrations applied, catalog seeded (211 identities, 322 forms; second seed changed nothing), `pnpm db:verify` passed with the pooled runtime role. The runtime password was generated for the check and not stored; reset it with a fresh value when setting the production environment.
- Production Neon Auth enabled on the `production` branch, database `neondb`. Localhost trust is disabled, email/password is disabled, and the only trusted domain is `https://edenforge.vercel.app`. Google still uses Neon's shared development provider until the owner adds the dedicated client. Do not enable Cloud Mode before that. The development branch is unchanged (localhost allowed, email/password on, preview origin trusted).
- Not yet done: dedicated Google client, backup key, first backup and restore test, Vercel production environment, deploy, smoke tests.

## Production Google OAuth values

- Authorized redirect URI: `https://ep-winter-silence-bbjm78g3.neonauth.c-15.us-east-1.aws.neon.tech/neondb/auth/callback/google`
- Authorized JavaScript origins: `https://edenforge.vercel.app` and `https://ep-winter-silence-bbjm78g3.neonauth.c-15.us-east-1.aws.neon.tech`
- Neon trusted domain: `https://edenforge.vercel.app` (added)
- Enter the client ID and secret in the Neon Console: production branch, Settings, Auth, OAuth providers. Do not use a command line that puts the secret in shell history. Use a separate client from the development one and keep its consent screen restricted to test users until the production smoke test passes.

## Backup key custody (Windows)

`scripts/backup-key.ps1` keeps the key out of Git, Vercel, logs and chat. In your own PowerShell window at the repository root:

1. `powershell -File scripts/backup-key.ps1 init` generates 32 random bytes and stores them encrypted for your Windows user in `%USERPROFILE%.edenforgeackup-key.dpapi`. Backups go in `%USERPROFILE%.edenforgeackups`, a folder only your user can read.
2. `powershell -File scripts/backup-key.ps1 reveal`, run once, only in your own terminal and not through the assistant, prints the key after you type REVEAL. Save it in your password manager, then clear the screen. Without a second copy, losing this machine makes every backup unreadable.
3. Commands that need the key run as `powershell -File scripts/backup-key.ps1 run <command>`. The key exists only in that process.

## First backup and restoration check

> **Superseded for 2.0.** This section describes the pre-Cloud-Teams procedure (`pnpm db:ledger` on the live source). From EdenForge 2.0 the live Production source is never fenced and `db:ledger` is only valid for a database without Cloud Teams. Use the clone-based procedure in section 2 and in `release-2.0-runbook.md`.

For a database that has no Cloud Teams tables (before migration 0005) the original procedure still applies: with the direct owner URL in `EDENFORGE_MIGRATION_DATABASE_URL` for that shell only, run `pnpm db:backup` and `pnpm db:ledger` through `backup-key.ps1 run`, restore the pair into a disposable branch that has had `db:migrate` and `db:seed` applied, confirm the counts, and delete the branch.

## 1. Order of operations

1. **Backup key.** The owner generates one with `openssl rand -base64 32` on their own machine and stores it in a password manager, separate from backup files. It never goes into Git, Vercel or chat.
2. **Resolver rule (live project).** Create it disabled, review it, then enable and publish:

   ```
   vercel firewall rules add "Resolve share links" --no-enable \
     --condition '{"type":"path","op":"eq","value":"/api/shares/resolve"}' \
     --condition '{"type":"method","op":"eq","value":"POST"}' \
     --action rate_limit --rate-limit-window 60 --rate-limit-requests 30 \
     --rate-limit-keys ip --rate-limit-algo fixed_window --yes
   vercel firewall rules enable "Resolve share links"
   vercel firewall publish --yes
   ```

   Verify against a disposable deployment, not a load test on the live site: request 31 inside a minute must return the edge 429. Rollback: `vercel firewall rules disable "Resolve share links"`, then publish.

3. **Production database.** In the Neon Console confirm the `production` branch and `neondb` are the target. In an operator shell only, set `EDENFORGE_MIGRATION_DATABASE_URL` to the direct owner URL, then run `pnpm db:migrate` and `pnpm db:seed` (expect 211 identities and 322 forms). Set the `edenforge_runtime` password through the direct connection, export the pooled runtime URL as `EDENFORGE_DATABASE_URL`, and run `pnpm db:verify`. Continue only if it prints "Database verification passed." Keep the direct URL out of Vercel.
4. **Dedicated production Google OAuth.** Follow "Google OAuth verification" in cloud-release.md with the production Auth base URL and production origin, after the development preview checks pass. The owner enters the client secret in Neon directly.
5. **Production environment.** Set `NEON_AUTH_BASE_URL`, a fresh `NEON_AUTH_COOKIE_SECRET`, the exact HTTPS `NEON_AUTH_APP_ORIGIN`, the pooled `EDENFORGE_DATABASE_URL` and `NEON_AUTH_DISCORD_ENABLED=false`. Auth variables are read at build time, so redeploy after setting them. Do this only after steps 2 to 4.
6. **First backup.** Take a recovery pair with the clone procedure in section 2 (a pre-Cloud-Teams database may still use `pnpm db:backup` and `pnpm db:ledger`), store it, and test the restore into a disposable branch.
7. **Deploy and smoke test** (section 4).

## 2. Backups and the recovery ledger

- Executed by: the project owner, manually.
- Cadence (2.0, Team Sharing schema): a recovery checkpoint after every release or schema change and at least weekly while the service has users. **Never run `fence-ledger` against the live Production source**, because a fenced database cannot reopen. For each checkpoint: (1) create a Neon branch of `production` as a clone, (2) prove the clone equals the live source when consistency matters (pause writes with the temporary firewall rule, quiet-database check, equal digests, section 3 of the runbook), (3) `backup` and `fence-ledger <file> <clone direct host>` from the clone through `backup-key.ps1 run`, (4) restore the pair into a separate migrated and seeded target and compare digests, (5) record SHA-256 of both files, copy them to an independent location and compare hashes, (6) delete the target and the clone. An ordinary live clone taken without proof of consistency is not an authoritative cut.
- Retention: 30 days; keep the pair that proved restoration until the next verified pair. Keep the key separate from the files, in a different storage location.
- A deletion or revocation made after the newest stored ledger is unknown to a disaster restore: take a new checkpoint after account deletions.
- Test a restore into a disposable branch once in the first week and after any schema change.
- Managed Auth identities are not part of the application backup.

## 3. Manual monitoring during the first week

Check daily: Vercel logs filtered for `edenforge.collection.read_unavailable`, `edenforge.collection.write_unconfirmed` and `edenforge.shares.resolve_unavailable`; 5xx and 429 counts; the firewall page; and the Neon Console for compute hours, storage and egress against the free plan.

If resolver 429s or 503s climb, tighten or temporarily block the route in the firewall. If errors spike, roll back to the guest-only release. Automated alerting is deferred pending owner approval.

## 4. Production smoke tests (synthetic account only)

1. The home page and catalog load, and Guest Mode works without signing in.
2. Google sign-in completes on the production origin, the session cookie is Secure and HttpOnly, and reload restores the session.
3. Record one form, refresh, and see the same cloud revision.
4. Create a hosted link, open it in a private window, revoke it, and see it unavailable.
5. Sign out; the old session no longer reaches `/api/collection`.
6. A failed callback ends on `/?auth=error`.
7. Delete the synthetic account with the documented procedure and confirm its link is gone.

## 5. Rollback

Redeploy the previous guest-only production build (v0.2.0). The additive migrations and cloud data stay in place. If data must go back, restore the newest backup and ledger into a fresh branch.

## Production release record: v0.3.5 (2026-12-04)

Deployed from `main` at `0db4a90` (tag `v0.3.5`) to `https://edenforge.vercel.app` as deployment `dpl_EnMH1TvY8PHkRTUyMpNRKpKu8MMz`. The previous guest-only production deployment (`edenforge-eak3vo7ko`) is the rollback target; redeploy or promote it to roll back.

Before release: the production Google provider was the dedicated standard client; localhost trust and email/password were disabled; the trusted domain was `https://edenforge.vercel.app`. The first encrypted backup and signed ledger (empty player tables, taken before any user existed) restored into a disposable branch, and a tampered ledger was refused. The production database passed `db:verify` with the runtime credential stored in Vercel. Final checks on the candidate: lint, typecheck, `pnpm test` (17), audit, `test:db`, `test:deletion`, `test:recovery`, cloud API, sharing API (with managed Auth deletion) and the four browser regressions all passed.

Production smoke tests, real Google account, visible browser:

- Home, catalog and Guest Mode load; anonymous `/api/collection` returns 401; email sign-up and Discord are rejected.
- Google sign-in on the production origin completed. Session cookies were Secure, HttpOnly, SameSite=Lax. Reload and a fresh context loaded from saved cookies both restored the session.
- Cloud persistence: a temporary form saved (revision 0 to 2), survived a reload, and was removed afterwards (revision 3, empty). The guest copy stayed unchanged throughout.
- Hosted sharing: preview showed one owned form; a 7-day link was created (201); an anonymous visitor in a separate context resolved it (200) and saw the snapshot with no session; after revocation the same address returned 404 and the unavailable notice.
- Sign-out returned 200; the old token then returned no account, 401 on `/api/collection`; the guest copy remained.
- Failed callbacks: a bogus verifier and an external `callbackURL` ended on `/?auth=error` with `Referrer-Policy: no-referrer`; a tampered state at the Neon callback redirected to the Neon error page with `error=state_mismatch` and no session.
- Console: no errors during the signed-in session.
- Live rate-limit rule: 30 POSTs to `/api/shares/resolve` from one IP in a minute reached the function (404 for an unknown token); the 31st and 32nd returned the edge 429 with `x-vercel-mitigated`.

Left as deferred or manual: a real consent denial and a second real Google account; automated alerting, Discord and CF-12. Recovery checkpoints (clone procedure, 30-day retention) and daily log, firewall and Neon usage checks for the first week are manual owner routines. The test account in production holds no data.
