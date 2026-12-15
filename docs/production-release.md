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

> **Superseded.** This describes the v0.3.5 guest-only rollback. For the current application use "Safe rollback" at the end of this document.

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

## Production release record: HF1 integrity hotfix (2026-12-13)

**Released:** `5dd41c35352438baaee27ea95e1f17a7c8168c0f` (tree `74de27def879a335d89c6187ad7eeedbc0b74c9a`, PR 49), as deployment `dpl_GodQPgXNDoERGaKkzfU6n61rHUQ2`, promoted without rebuilding. Previous deployment and rollback target: `dpl_7YN4zXM8gXRs5XwRxE4u4HzHLFUY` (READY). No migration, seed, database, Blob, firewall, project setting or project variable was changed.

**Build.** From a clean worktree at the SHA: lint (0 errors), typecheck, `pnpm test` (402), `catalog:verify`, `pnpm build`. Uploaded from `git archive` of the SHA (tar sha256 `3ecd03c2efd44075…`), with the 46 files `.vercelignore` excludes and `.vercelignore` itself removed, so `public/data/characters.v1.json` is kept (§11 of the 2.0 runbook). `vercel deploy --prod --skip-domain` with metadata `release=hf1`, `source=git-archive-5dd41c3`, `commitSha`, `tree`. The Ignored Build Step stays `[ "$VERCEL_ENV" != "preview" ]`; the Git Production build of the merge was cancelled by it, as designed.

### Mandatory deployment-scoped configuration

The live Production configuration is **not** fully described by the project's Production variables. The previous deployment carried these values as deployment-scoped overrides, and the owner authorized repeating them for HF1:

| Variable                                  | Build | Runtime | Value     |
| ----------------------------------------- | ----- | ------- | --------- |
| `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT` | yes   | yes     | `1`       |
| `EDENFORGE_REQUEST_CSP`                   | yes   | no      | `enforce` |

```
vercel deploy --prod --skip-domain \
  --build-env EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1 \
  --env EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1 \
  --build-env EDENFORGE_REQUEST_CSP=enforce
```

**Every later Production build must pass these three overrides** until a separate decision moves them into project-scoped configuration. A build without them silently turns off Strategy Requests and downgrades the CSP to report-only. Before promoting, compare the candidate's build and runtime env key names with the live deployment's (`vercel api /v13/deployments/<id>`, names only).

**Update 2026-12-15.** The decision was made: `EDENFORGE_REQUEST_CSP=enforce` and `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1` are now project variables on the Production target only (Config type, added 15:26 UTC). Preview and Development carry neither. A Production build made without the command-line overrides therefore still receives both, but the overrides stay in the command and every promotion passes the gate in "Publication gate" below.

Artwork stays enabled: `NEXT_PUBLIC_ARTWORK_BASE_URL` (project variable) is kept and `NEXT_PUBLIC_ARTWORK_DISABLED` is not set. Redistribution permission for the portraits remains a separate, unresolved matter; this release does not establish it.

### Verification

- **Before promotion** (candidate URL through the project's existing automation bypass, sent only to the candidate host): READY; env key names identical to the live deployment's; alias still on `dpl_7YN4zX…`; CSP header byte-identical to live, enforced, no `unsafe-eval` or `vercel.live`, artwork origin in `img-src`. Browser suite, synthetic Guest data, 1280×900 and 390×844 in light and dark: 117/117.
- **After promotion:** `edenforge.vercel.app` → `dpl_GodQPgXNDoERGaKkzfU6n61rHUQ2`; the same suite 117/117; firewall configuration unchanged (version 12); no runtime errors.
- **Guest suite contents:** Requests in the navigation and `/requests` workspace (signed-out API 401, not the disabled 503); no Character Build; unconfirmed Stellar records labelled and clearable, no control to create new ones, Undo; import keeps legacy records; verified statistics; Recorded / Not yet filters; Lowest completion sort; guest link explanation and read-only view; a guest link created by the previous deployment opens on the new one; portraits from the Blob origin in collection, detail, Team Builder and Sidekick picker, fallback for forms without a portrait; Sidekick wording; no console errors, CSP violations, unexpected origins or overflow.
- **Real Google sign-in (owner's account, visible browser):** Cloud collection loaded (133 forms); a Stellar Awakening on a confirmed form recorded, persisted across reload, cleared, restored by Undo and cleared again; collection digest identical before and after; Stellar controls only on the 153 confirmed forms; session cookie not readable from script. Hosted Collection link: created, opened by an anonymous visitor (resolve 200, no session), revoked, then "Collection link unavailable" (404). Cloud team: character placed and saved, Team Sharing published, opened anonymously (200, portraits), revoked ("This page has been closed"), team emptied again. Strategy Request: a temporary request published, its public page opened anonymously (200, portraits, "Sign in to contribute"), then deleted ("This request isn't available").
- **Not verified on Production:** a proposal sent by a second account (needs another account); sign-out and failed-callback paths (unchanged by HF1).

## Production release record: #68 and #69, and the publication incident (2026-12-15)

**Released.** #68 (Astrolabe character detail and identity-scoped points) merged at 13:48 UTC as `969087b`. #69 (five-star rarity for Stellar Awakening) merged at 14:35 as `91c774e`, tree equal to the approved head `3fb4de8`. Live: `dpl_EPp2zC3K9nrNJPu7KE6n98NqEa1N`, built from `git archive` of `91c774e` with the three overrides and promoted at 14:41. No migration, seed, checkpoint or database change.

### Incident: a Production deployment without the overrides

| Time (UTC)     | Event                                                                                                                                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 13:48:21       | Git push of `969087b`; the Ignored Build Step cancels the build, as designed.                                                                                                                                                     |
| 13:48:54       | A second Production deployment of the same commit, `dpl_FbxPWjyNNu9YbcoNFAAp1cv5UMWt`, is created through an assistant's Vercel connector from the Git source. It skips the Ignored Build Step and carries none of the overrides. |
| 13:50:06       | It is aliased to `edenforge.vercel.app`.                                                                                                                                                                                          |
| 14:35:50       | Git push of `91c774e`; cancelled by the Ignored Build Step.                                                                                                                                                                       |
| 14:38 to 14:41 | CLI deployment with the overrides, checked and promoted.                                                                                                                                                                          |
| 15:26          | Both variables added to the project, Production only. No deployment.                                                                                                                                                              |

**Duration.** About 51 minutes of live Production (13:50 to 14:41).

**Effects.** The CSP was served as `content-security-policy-report-only`, so violations were reported and not blocked. With `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT` absent, every Strategy Requests route answered 503 and the Requests entry and page were hidden; the tables had the same digests as at the previous checkpoint, so nothing was written. Hobby runtime logs keep one hour, so requests between 13:50 and 14:24 cannot be inspected. Database, authentication, catalog, collection and teams were not affected.

**Cause.** The project activity log shows two deployments for `969087b` and no project-setting change between 13:00 and 15:00. The Ignored Build Step only cancels Git-triggered builds; the second deployment did not come from that path. Its deployment record has no override variables, and the overrides lived only in the release command. This was a regression of the publication procedure documented above, not a gap in it.

**Corrective actions.** The flags are now persistent project variables (see the update above), the publication gate below is mandatory, and any Production deployment by any tool must follow this document.

**Rollback reference.** `dpl_FbxP…` is not a valid rollback target: it has report-only CSP and no Strategy Requests flag.

### Publication gate

`ops/release-gate.mjs` is read-only and prints names and statuses, never values. It needs the Vercel CLI signed in and a checkout linked to the project.

```
node ops/release-gate.mjs self-test
node ops/release-gate.mjs pre  <candidate deployment id> [live deployment id]   # before vercel promote
node ops/release-gate.mjs post [origin]                                          # after it; default https://edenforge.vercel.app
```

- **Mandatory.** No promotion without a passing `pre`, and no release is closed without a passing `post`. A failure means do not promote, or roll back with "Safe rollback".
- **Expected values are written in the script**, not copied from an earlier deployment: the candidate is a READY Production deployment; the Strategy Requests flag is set at build and at runtime and the CSP mode at build; with a live id, no variable name of the live deployment is missing; and the responses show an enforced policy that is not report-only, restricts `default-src` to self, forbids framing and has no `unsafe-eval`, Strategy Requests API 401 signed out (not 503), collection API 401, `/admin` 404 with `no-store`, home and catalog 200.
- **Why by effect.** The deployment API lists variable names, not values, so values are checked through their behavior. `pre` reaches the protected candidate with `vercel curl`, which handles deployment protection without a secret in the command.
- **Verified 2026-12-15.** `self-test` covers a healthy response and five failures. `pre` fails the incident deployment (flags absent, API 503, no enforced CSP) and passes the live one; `post` passes the live site.
- **Placement.** The script sits in `ops/` on purpose, outside the paths that start the database workflow.

### Safe rollback

Not executed; for a live regression that cannot be fixed forward quickly.

1. **Pick the target.** A READY Production deployment with an equivalent configuration. Run `node ops/release-gate.mjs pre <target id> <live id>`; it must pass. On 2026-12-15 that is `dpl_38uTiNp12prF9E1ftTV7FknCZgNW` (the A1-R release, before #68 and #69). Targets older than A1-R lack `EDENFORGE_ADMIN_DATABASE_URL`, fail the check and would drop `/admin`: a deliberate decision, never a default.
2. **Check schema compatibility.** #68 and #69 contain no migration, and migrations up to 0016 are additive, so older application code runs against the current schema. A target older than the migration that created the tables it reads needs its own check.
3. **Switch.** `vercel rollback <target id>` changes the alias without rebuilding; it has not been tried on this plan, and `vercel promote <target id>` is the fallback. A rollback turns off automatic assignment of the production domain, so later Git or connector builds do not take it until a promotion is made on purpose.
4. **Verify.** `node ops/release-gate.mjs post`, runtime errors for the next hour, and one signed-in load of the collection.
5. **Data.** A rollback never touches the database. A data restore is a separate procedure (section 2 and `release-2.0-runbook.md`); do not pause writes or restore for an application rollback.
6. **Record.** Time, target, gate output and reason, and keep the failed deployment for diagnosis.
7. **Afterwards.** Fix forward with a new deployment using the overrides, run the gate and promote on purpose, which restores normal production assignment.

### Smoke test of #68 and #69: residue and pending checks

A Production smoke test on the owner's own collection, form `anabel`, verified in the database after each step: ownership, rarity 4, Stellar Awakening setting rarity 5 and Stellar in one write, rarities 2 to 4 blocked, identity points persisting across styles, Alter independent, a link created with rarity and points hidden holding neither, and revocation. One row remains for that form (not owned, no rarity, Stellar recorded as `false`); the interface cannot delete it or return Stellar to unrecorded, and direct SQL was not used. Still pending as manual checks: Shadow Points, Undo, and the authenticated Admin view including session renewal. Not verified: that the shared view is identical for recorded rarities 2 and 5 (covered by the PR's local test).
