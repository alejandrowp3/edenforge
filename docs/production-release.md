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

Redeploy the previous guest-only production build (v0.2.0). The additive migrations and cloud data stay in place. If data must go back, restore the newest backup and ledger into a fresh branch. Take and restore backups with recovery tools at least as new as the data: see the strict snapshot fields in `strategy-requests-api.md`.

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

Artwork stays enabled: `NEXT_PUBLIC_ARTWORK_BASE_URL` (project variable) is kept and `NEXT_PUBLIC_ARTWORK_DISABLED` is not set. Redistribution permission for the portraits remains a separate, unresolved matter; this release does not establish it.

### Verification

- **Before promotion** (candidate URL through the project's existing automation bypass, sent only to the candidate host): READY; env key names identical to the live deployment's; alias still on `dpl_7YN4zX…`; CSP header byte-identical to live, enforced, no `unsafe-eval` or `vercel.live`, artwork origin in `img-src`. Browser suite, synthetic Guest data, 1280×900 and 390×844 in light and dark: 117/117.
- **After promotion:** `edenforge.vercel.app` → `dpl_GodQPgXNDoERGaKkzfU6n61rHUQ2`; the same suite 117/117; firewall configuration unchanged (version 12); no runtime errors.
- **Guest suite contents:** Requests in the navigation and `/requests` workspace (signed-out API 401, not the disabled 503); no Character Build; unconfirmed Stellar records labelled and clearable, no control to create new ones, Undo; import keeps legacy records; verified statistics; Recorded / Not yet filters; Lowest completion sort; guest link explanation and read-only view; a guest link created by the previous deployment opens on the new one; portraits from the Blob origin in collection, detail, Team Builder and Sidekick picker, fallback for forms without a portrait; Sidekick wording; no console errors, CSP violations, unexpected origins or overflow.
- **Real Google sign-in (owner's account, visible browser):** Cloud collection loaded (133 forms); a Stellar Awakening on a confirmed form recorded, persisted across reload, cleared, restored by Undo and cleared again; collection digest identical before and after; Stellar controls only on the 153 confirmed forms; session cookie not readable from script. Hosted Collection link: created, opened by an anonymous visitor (resolve 200, no session), revoked, then "Collection link unavailable" (404). Cloud team: character placed and saved, Team Sharing published, opened anonymously (200, portraits), revoked ("This page has been closed"), team emptied again. Strategy Request: a temporary request published, its public page opened anonymously (200, portraits, "Sign in to contribute"), then deleted ("This request isn't available").
- **Not verified on Production:** a proposal sent by a second account (needs another account); sign-out and failed-callback paths (unchanged by HF1).

## Production release record: Recovery P0 (2026-12-16)

**Released:** `87c32ef608a67ad65bce9becced90a6e4a8e54cd` (merge of PR 72, tree `70132f5feb85d3b4ee0ca8ec1773685cb4a04e65`, equal to the tree of the PR head `5e643e7`), as deployment `dpl_GnToxJBdiAyTZxNj4L8UNQ9FfVMQ`, promoted without rebuilding. Previous deployment and rollback target: `dpl_ByXAFi4cVU2PhMN4oE9DhQ1JebtW` (READY). No migration, seed, database, Blob, firewall, project setting or project variable was changed.

**Scope.** Collector's Edition recovery: Astrolabe framing and a local shared-element (WAAPI) portrait transition instead of a document View Transition; Requests management panel scoping; Light/Shadow Points on cards; `content-visibility` on the gallery; GridFlip and SeatMotion measuring only what changed; stable status row and skeletons for Collection, Teams, Requests and shared views; hover cost; image priority for the first cards; AGENTS.md rule on version-pinned Next.js documentation. `vercel.json` now also excludes `recovery/p0` from automatic deployments.

**Integration.** PR 72 CI (database suites on a throwaway PostgreSQL): first run 19/20, `admin-route` failed because its browser test still expected the pre-recovery pulse skeleton; the owner approved a test-only fix (`5e643e7`); second run 20/20. Local `--no-ff` merge with the noreply author and committer; `main` CI after the merge passed. The Git Production build of the merge was cancelled by the Ignored Build Step, as designed.

**Build.** Uploaded from `git archive` of the merge SHA with `.vercelignore` and the 46 files it excludes removed (590 files, `public/data/characters.v1.json` kept), using the mandatory overrides:

```
vercel deploy --prod --skip-domain \
  --build-env EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1 \
  --env EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1 \
  --build-env EDENFORGE_REQUEST_CSP=enforce
```

Metadata `release=recovery-p0`, `source=git-archive-87c32ef`, `commitSha`, `tree`. Build 35 s on the basic machine. `NEXT_PUBLIC_ARTWORK_BASE_URL` kept; `NEXT_PUBLIC_ARTWORK_DISABLED` not set.

### Verification

- **Before promotion** (candidate URL through a temporary share link, 23-hour expiry): `ops/release-gate.mjs pre` passed (Production target, READY, no build or runtime variable name missing against live, both flags present). CSP enforced and byte-identical to live, no `unsafe-eval`, artwork origin in `img-src`. `/api/strategy-requests` and `/api/collection` 401, `/admin` 404 `private, no-store`, catalog 200, `/ui-lab` 404. Alias still on `dpl_ByXAFi…`.
- **Guest smoke on the candidate**, synthetic local data only, 1440×900 light and dark, 390×844 light and dark with reduced motion: 75/75. Skeleton before content; Grid and Codex; portraits from the Blob origin; a local record and a synthetic 0 Light/Shadow Points value shown on the card; Stellar control; Astrolabe opens with focus inside, closes with focus back on the card and scroll kept, no leftover clone; Team Builder; Requests signed-out workspace (not disabled); no console errors, CSP violations, unexpected origins, failed requests or horizontal overflow.
- **After promotion:** `edenforge.vercel.app` → `dpl_GnToxJBdiAyTZxNj4L8UNQ9FfVMQ`; `ops/release-gate.mjs post` passed; the smoke at 1440 light 27/27; no runtime error logs.
- **Not verified on Production:** real Google sign-in and Cloud paths (unchanged server code; covered by the CI database suites); Safari, Firefox, real touch, Offline, real GPU.
- **Known limitations:** FCP/LCP inconclusive in the lab; a residual ~60–70 ms long task when the Astrolabe closes; after a double click with reduced motion, Escape does not close the Astrolabe until it is focused; no pending-navigation feedback on slow CPUs; art refinement pending.

## Production release record: Navigation optimizations N1-B/C/D (2026-12-16)

**Released:** `3527b091ab87a726b3018ee307129c958053eb50` (merge of PR 74, tree `ec27c688a29da49fd014f5925d3fefd41de8124c`, equal to the tree of the PR head `5dbda4f`), as deployment `dpl_25UF2tDN3L1UAkdxr2sxD1L8aHTN`, promoted without rebuilding. Previous deployment and rollback target: `dpl_GnToxJBdiAyTZxNj4L8UNQ9FfVMQ` (READY). No migration, seed, database, Blob, firewall, project setting or project variable was changed.

**Scope.** Three independent changes, kept as separate commits: N1-B, a pending-navigation indicator on the AppShell links (`useLinkStatus`, a 2 px line with the existing `focus` token and an sr-only status); N1-C, `prefetch={false}` on the two links back to Collection in the policy layout, so reading Privacy, Credits or Guidelines no longer downloads the player shell before a click; N1-D, alphabet (A–Z) navigation that does not re-render Collection, plus the R1 fixes (wheel, touch, scrollbar and navigation keys stop a jump; the active letter at the end of the list follows the real position; a jump never lands on a stale target after a search, filter, view, density or navigation change). N1-A (deferring Collection) is not included and stays deferred to the AppShell lifecycle work.

**Integration.** PR 74 CI: 22/22 checks. Local `--no-ff` merge with the noreply author and committer. The Git Production build of the merge was cancelled by the Ignored Build Step, as designed.

**Build.** Uploaded from `git archive` of the merge SHA with `.vercelignore` and the 46 files it excludes removed (590 files, `public/data/characters.v1.json` kept; the same 46 files as the previous release), using the mandatory overrides:

```
vercel deploy --prod --skip-domain \
  --build-env EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1 \
  --env EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1 \
  --build-env EDENFORGE_REQUEST_CSP=enforce
```

Metadata `release=n1-navigation`, `source=git-archive-3527b09`, `commitSha`, `tree`.

### Verification

- **Before merging** (local production build of the integrated candidate, synthetic Guest data, local portraits, CSP enforce, nothing sent to Blob or Production): typecheck, lint (0 errors; 2 existing warnings), `pnpm test` 463/463, standard build; the A–Z desktop-grid group 21/21; N1-B indicator shown on a Teams navigation with focus and `aria-current` kept, cleared on arrival, Back working; N1-C with no prefetch of `/` from `/privacy` and a working return link; no console errors, CSP violations or external requests.
- **Before promotion:** `ops/release-gate.mjs pre` passed 7/7 (Production target, READY, no build or runtime variable name missing against live, both flags present). No candidate browser smoke was run: no share link or bypass was created for the candidate.
- **After promotion:** `edenforge.vercel.app` → `dpl_25UF2tDN3L1UAkdxr2sxD1L8aHTN`; `ops/release-gate.mjs post` passed 6/6 (home 200, CSP enforced and not report-only, Requests and collection APIs 401 signed out, `/admin` 404 `private, no-store`, catalog 200); no runtime error logs in the first 15 minutes.
- **Not verified on Production:** the changes themselves in a browser (no Production smoke); real Google sign-in and Cloud paths; shared snapshots, valid or revoked; Safari, Firefox, real touch devices, real GPU; field metrics. Timings in the PR 74 and N1 reports are local, headless and noisy.
- **Known limitations:** in Grid, rapid presses (90 ms apart) request about 5 times more portraits than the previous behavior (no worse than the first N1-D version); in Chrome the first wheel tick that interrupts a jump is spent stopping it; N1-C moves the download of the player shell to the moment a reader returns to Collection (about 201 KB of JavaScript saved before the click on policy pages, loopback transfer in the lab, not Vercel traffic); WebKit timing inconclusive in the lab; FCP/LCP still inconclusive.

## Production release record: Collection visual polish (2026-12-16)

**Released:** `f4bd3ce60db61060778ef2882434ea1c4f76fe22` (merge of PR 76, tree `98256aebfae9d0c0032ea4095a3f5d745087f73c`, equal to the tree of the PR head `646734e`), as deployment `dpl_HfXhbvHt4r7ZxwetMQx1uAFrHnPF`, promoted without rebuilding. Previous deployment and rollback target: `dpl_25UF2tDN3L1UAkdxr2sxD1L8aHTN` (READY). No migration, seed, database, Blob, firewall, project setting or project variable was changed.

**Scope.** Codex rows keep a 44 px star slot so the element and Light/Shadow columns stay in one place (before, rows without a star shifted them 32 px and 40 px); the slot is decided from the whole catalogue, is not reserved in a shared view with no recorded star, and is dropped when empty below 336 px. The style ribbon (NS/AS/Alter) no longer meets the frame hairline (top-left corner mark removed). The hover glint and satin band use two new semantic tokens, `glint` and `satin` (light values equal to the previous ones, softer warm light in dark). On the desktop plate, the portrait also opens the Astrolabe for a pointer; it is not a tab stop (Details serves the keyboard) and focus returns to it, with a visible ring, when the Astrolabe closes.

**Integration.** PR 76 CI: 22/22 checks. Local `--no-ff` merge with the noreply author and committer; merge tree equal to the PR head tree. The Git Production build of the merge was cancelled by the Ignored Build Step, as designed.

**Build.** Uploaded from `git archive` of the merge SHA with the same 46 files excluded (plus `.vercelignore` and `.gitignore`) and the mandatory overrides (`EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1` at build and runtime, `EDENFORGE_REQUEST_CSP=enforce` at build, `--skip-domain`). The first deploy attempt, which also sent the `commitSha` and `tree` metadata, was refused with "Not authorized"; the second, with `release=collection-visual-polish` only, succeeded. This deployment therefore has no `commitSha` or `tree` metadata; the SHA and tree are recorded here.

### Verification

- **Before merging** (local production build, synthetic Guest data, local portraits, Blob requests intercepted or blocked, CSP enforce): typecheck, lint (0 errors; 2 existing warnings), `pnpm test` 463/463 (one unidentified transient failure in 1 of 6 local runs right after browser scripts; the other five passed). Codex columns on 14 rows at 1440 px: one x position per column in light and dark (was two). Dark hover luminance change under the pointer reduced by about 10.8 levels; light unchanged. Plate portrait opens the Astrolabe, Escape closes it and focus returns to it; the plate button focus ring measured the same as Details. Row layout at 320, 360 and 390 px compared with the previous layout (identical at 320 and 390, +0.6% total height at 360); no horizontal overflow; no console errors or external requests. Re-measured with the official `playwright-cli`.
- **Reviews:** one independent and one adversarial reviewer. Findings fixed before merge: invisible focus ring on the plate button, 157 extra wrapped rows at 320 px, the star slot decided from the filtered list.
- **Before promotion:** `ops/release-gate.mjs pre` passed 7/7.
- **After promotion:** `edenforge.vercel.app` → `dpl_HfXhbvHt4r7ZxwetMQx1uAFrHnPF`; `ops/release-gate.mjs post` passed 6/6; no error logs in the first minutes.
- **Not verified:** the changes in a browser on Production (no share link or bypass was created); Safari, Firefox, real touch devices, forced-colors, real GPU cost; the shared (read-only) view in a browser; field metrics.
- **Known limitations:** the loading skeleton row geometry already differed from real rows and is unchanged; below 336 px rows without a star lose column alignment by design; dark foil cards still use the pearl for their band, so they look cooler than the new warm glint.
