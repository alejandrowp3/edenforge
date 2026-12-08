# EdenForge 2.0 — Production release runbook and preflight

Status: preflight completed 2026-12-08 against approved baseline `b0cf78a3ebc114394a700262e18cc399812f009f`. Nothing in this document has been executed on Production. Every step below needs the owner's explicit authorization for the Production stage. Discord stays deferred (`NEON_AUTH_DISCORD_ENABLED=false`).

## 1. Preflight facts (read-only, 2026-12-08)

| Item                   | Observed                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authoritative source   | Neon project `icy-silence-96249265`, branch `production` (`br-nameless-lake-bb4tcjua`), endpoint `ep-winter-silence-bbjm78g3`, database `neondb`                                                                                                                                                                                                                                                                           |
| Migration journal      | 10 applied (0000–0009). Repo journal has 13 (0010 `team_sharing_foundation`, 0011 `team_sharing_primitives`, 0012 `team_sharing_recovery_v3` pending). No Team Sharing tables exist yet                                                                                                                                                                                                                                    |
| Control state          | `cloud_team_control` is `ready`, with a source id and a generation. Production data: 1 account, 1 owned form, 6 collection links, 0 teams, 5 team-deletion markers, 332 forms, 217 identities                                                                                                                                                                                                                              |
| Pending migrations     | Additive: 3 new tables, a write-guard trigger, constraint/policy replacement on the new Team Sharing tables only. No data deletion, no change to player rows                                                                                                                                                                                                                                                               |
| Production environment | `NEON_AUTH_BASE_URL/COOKIE_SECRET/APP_ORIGIN`, `EDENFORGE_DATABASE_URL`, `NEON_AUTH_DISCORD_ENABLED`, `EDENFORGE_CLOUD_TEAMS_DEVELOPMENT` exist. **Absent: `EDENFORGE_TEAM_SHARING_DEVELOPMENT`, `EDENFORGE_TEAM_SHARE_KEYRING`**                                                                                                                                                                                          |
| Consequence            | Deploying 2.0 keeps Team Sharing closed (all its entry points are gated by the flag and the keyring). Cloud Teams is already enabled in the current Production build                                                                                                                                                                                                                                                       |
| Google OAuth           | Production Neon Auth has the dedicated Google client; localhost trust and email/password are off; trusted origin is only `https://edenforge.vercel.app`. One Google account exists in Production Auth. Completed login evidence: v0.3.5 release record (2026-12-04), see `production-release.md`. No new interactive Google login on the 2.0 Preview is recorded; Production Auth and origin do not change in this release |
| Rollback deployment    | `dpl_9VL66bFhm1JzswEQXN3td1S6rZeC` (SHA `14e6beb`, PR #9 merge) serves `edenforge.vercel.app`. Its recovery tools equal those of `2c00177`. Main commits since then end CANCELED (Preview-only)                                                                                                                                                                                                                            |
| Edge rule              | Firewall enabled, 1 active custom rule (resolver rate limit)                                                                                                                                                                                                                                                                                                                                                               |
| Backups                | Key file present (DPAPI) under `%USERPROFILE%\.edenforge`. The only backup/ledger pair is `prod-20261204T180342Z`, taken before any user existed: **stale, not a usable cut**                                                                                                                                                                                                                                              |
| Writers                | Routes: `/api/account`, `/api/auth/*`, `/api/collection`, `/api/shares`, `/api/shares/resolve`, `/api/team-shares`, `/api/team-shares/resolve`, `/api/teams`, `/auth/complete`. No cron, drain or queue in `vercel.json`. Operator scripts: `db:*`                                                                                                                                                                         |

Not verifiable without decrypting secrets (not done): the values of Production flags and `NEON_AUTH_APP_ORIGIN`. Check them by behavior after deploy.

## 2. Two recovery procedures, kept apart

- **Isolated recovery rehearsal.** Operates only on a clone or branch of the authoritative cut. It may run backup, ledger, `fence-ledger` and restore there. The live source is never fenced. Used before the window and may be repeated.
- **Permanent source retirement.** `fence-ledger` on the live Production source makes it unreopenable; restore then goes to a new branch and the application and Auth are repointed. It is a disaster or cutover decision, **not part of this release**.

This release is an **in-place migration** (additive, gates closed). The backup taken at the cut is a safety net, not a cutover.

## 3. Execution sequence

Steps 0–1 do not touch the live source. Steps 2–9 happen in one authorized window. Commands run in the owner's own terminal; the key and the direct owner URL never go to chat, Git or Vercel.

0. **Rehearsal on a clone (before the window).** Branch `production` into a disposable child branch. Take a v2 backup and ledger with the pinned `2c00177` tooling, restore into a second disposable branch migrated to 0009, compare counts. On the clone apply 0010–0012 with the candidate checkout, run `pnpm db:seed`, `pnpm db:verify`, then v3 `db:backup`, `db:ledger`, restore. Delete both branches. The clone holds real user data: keep it inside the project and remove it the same day.
1. **Freeze the candidate.** Exact SHA, clean checkout, Node 24, pnpm 10: `pnpm install --frozen-lockfile`, lint, typecheck, `pnpm test`, `pnpm catalog:verify`, `pnpm build`. Confirm the rollback alias still points at `dpl_9VL66…`.
2. **Pause writers.** Add a temporary firewall rule denying `POST, PUT, PATCH, DELETE` on `/api/` (the resolver rule stays). Publish. Verify each route above answers the edge denial: `/api/collection`, `/api/teams`, `/api/shares`, `/api/team-shares`, `/api/account`, `/api/shares/resolve`, `/api/team-shares/resolve`. Auth routes under `/api/auth/*` only write Neon Auth tables, not `edenforge`; they are denied by the same rule. Never exercised on Production before: if the rule does not hold, stop.
3. **Drain.** Wait at least 5 minutes (default function timeout 300 s). With the direct owner URL, confirm no active session of `edenforge_runtime` is writing, and that the control state is `ready`.
4. **Authoritative cut.** From the pinned `2c00177` checkout: `backup-key.ps1 run` with `pnpm db:backup` and `pnpm db:ledger` into `%USERPROFILE%\.edenforge\backups`. Record row counts, the journal length and the cut time. Store key copy and files separately.
5. **Isolated restore check.** Restore that pair into a disposable branch migrated to 0009 and seeded. Counts must equal step 4. Delete the branch.
6. **Migrate.** In the candidate checkout: `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:verify` with both URLs. Required: journal 13, counts equal to step 4, `cloud_team_control` still `ready`, verification passes. Any failure: stop, do not deploy.
7. **v3 backup.** `pnpm db:backup` and `pnpm db:ledger` with the current tooling. Store beside the v2 pair.
8. **Deploy** the exact SHA to Production (see decision D5), with the Team Sharing flag and keyring still absent. Verify the deployment id and SHA, then `/`, `/teams`, anonymous `/api/collection` and `/api/teams` (401), and `/api/team-shares/resolve` closed.
9. **Unpause and smoke test.** Disable and publish the removal of the pause rule. Synthetic account on the Production origin (Google, Secure/HttpOnly cookies): Guest catalog and Guest teams; record a form and reload; create, edit, duplicate and delete a Cloud team; Collection link create, open anonymously, revoke; sign-out invalidates the old token; failed callback ends on `/?auth=error`; console and 5xx clean for 30 minutes. Delete the synthetic account with the documented purge.

Team Sharing enablement is a **separate approval** after step 9: generate a versioned keyring, set `EDENFORGE_TEAM_SHARE_KEYRING` and `EDENFORGE_TEAM_SHARING_DEVELOPMENT=1` as sensitive Production variables, redeploy, and repeat the sharing smoke (publish, resolve anonymously, revoke, copy). Disabling means removing the flag and redeploying.

## 4. Rollback conditions

- **Before step 8** (including a failed step 6): nothing is live. Keep additive migrations. Unpause. Do not restore.
- **After step 8** if a smoke test fails, errors rise, or Collection/Teams reads fail: `vercel rollback` to `dpl_9VL66bFhm1JzswEQXN3td1S6rZeC`, keeping the pause rule on writes until checked. **Known gap:** the rehearsal verified the old runtime's Collection against the migrated schema, but not its Cloud Teams. After rolling back, treat Teams writes as unverified and verify them before unpausing.
- **Data loss or corruption:** restore the step 4 or step 7 pair, with its ledger, into a fresh branch and repoint application and Auth. That is a source-retirement decision and needs separate owner approval.

## 5. Artwork readiness (no upload done)

- **Assets:** 332 forms; 325 have thumbnail, card and artwork WebP (975 files, 83,160,648 bytes). Seven forms have none and keep the crest fallback: `asellus, darunis, erina, gustave, mazrika-as, polka, rasz`. The per-file manifest (key, bytes, SHA-256) is in the ignored `research/generated/release/artwork-manifest.json` and stays out of Git.
- **Permission status (recorded, not assumed):** every one of the 325 records says `Unverified; private local development only`, credit `Another Tier; original rights holder unverified`, sourced from a third-party image CDN. There is **no redistribution approval**. `docs/design-system.md` forbids shipping such art. Publication is blocked until the owner records written permission per rights holder.
- **Storage plan:** one public Vercel Blob store, keys `<form-id>.webp`, `<form-id>.card.webp`, `<form-id>.artwork.webp`, uploaded without overwrite and with a long `cacheControlMaxAge`. Set `NEXT_PUBLIC_ARTWORK_BASE_URL` to the store origin (HTTPS, no credentials, query or hash). Plan limits must be checked when the store is created.
- **Catalog mapping:** for each of the 325 forms set `portrait.assetKey = <form id>` and keep `portrait.revision` from the manifest. The URL becomes `<base>/<assetKey>[.card|.artwork].webp?v=<revision>`, so a new revision is a new cache key. The public catalog must carry the real permission and credit text only after permission exists.
- **Attribution:** show the recorded credit with each portrait; the `credit`, `permission` and `source` fields are the record.
- **Kill switches:** `NEXT_PUBLIC_ARTWORK_DISABLED=true` and a rebuild hides all artwork. `portrait.disabled` hides a form. Deleting the Blob object revokes access; cached copies may persist.
- **Exact owner action to authorize publication:** (1) record written redistribution permission and credit wording for the artwork, (2) approve creating the public Blob store, uploading the 975 files listed in the manifest, setting `NEXT_PUBLIC_ARTWORK_BASE_URL`, and shipping the catalog mapping in a reviewed commit.

## 6. Owner decisions

1. Authorize the Production stage and a maintenance window (steps 2–9).
2. Confirm the in-place migration mode (recommended) rather than source retirement.
3. Authorize the production clone for rehearsal (step 0) and its same-day deletion.
4. Approve the temporary write-deny firewall rule and the expected downtime.
5. Lift the Preview-only restriction for the exact SHA. The mechanism that cancels `main` Production builds is not visible in `vercel.json` or the project settings read; the owner must identify it.
6. Run steps 4–7 in the owner's terminal with the direct owner URL and the backup key.
7. Confirm a second copy of the backup key exists in the password manager (`reveal` was documented, not verified).
8. Decide whether to enable Team Sharing right after step 9 or in a later release.
9. Decide the artwork path: obtain permission, or ship 2.0 with crest fallbacks.
