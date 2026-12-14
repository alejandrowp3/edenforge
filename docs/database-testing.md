# Database testing

GitHub Actions is the default: `.github/workflows/database-tests.yml` runs the suites in `tests/local/suites.json`
against a throwaway PostgreSQL 17. How it works is described in `tests/local/README.md`.

## What the `neon.tech` block does and does not do

The test preload ends a test process that opens a **WebSocket** to a `neon.tech` host, which is how the Neon driver
connects. It is **not a network firewall**: it does not cover plain TCP, HTTP requests, other hosts, or a child process
started without the preload. The other safeguards are that CI holds no Neon or Production credentials, that test URLs
use placeholder hosts, and that the disposable mode refuses a Neon server.

`admin-overview` uses its own database with a test-only `neon_auth` stand-in (`tests/local/init.sql`). It shows PostgreSQL behaviour only: not managed Neon Auth, its real schema and grants, or the Neon pooler.

`admin-route` runs `next build` and `next start` against the same kind of database and answers the real Managed Auth SDK from a stand-in provider, preloaded into that server only (`tests/local/fake-auth.mjs`). In CI it also installs Chromium for the browser checks and uploads screenshots of synthetic data; without `EDENFORGE_BROWSER_MODULES` those checks are skipped.

## Suites outside CI

Classified from each file's header and test titles, not by comparing assertions one by one.

| Class | Suites | When to run |
| --- | --- | --- |
| Ongoing, not yet in CI | `team-sharing-request` (needs `--experimental-test-module-mocks`); the ledger validation and backup authentication tests in `recovery` | Should run routinely. They need no database. |
| Managed Neon Auth | `cloud-api`, `sharing-api` | Only with explicit authorization, when sign-in or the hosted-sharing API changes. |
| Migration evidence | the database scenario in `recovery`; `historical-recovery`, `cloud-teams-recovery`, `team-sharing-foundation`, `team-sharing-legacy-restore`; `scripts/historical-p2` | On demand, when an old migration or old-format restore code changes. They need older schemas or checkouts and still target Neon. |
| Candidates to retire | `cloud-teams-rollback`, `team-sharing-runtime` (compatibility of releases that are no longer rollback targets) | Retire after confirming no assertion is unique. |
| Retired | `strategy-requests-p5.rehearsal`, `pnpm measure:s1b:*` (they needed the EdenForge-Lab project, deleted 2026-12-14) | Never. Kept as evidence; do not point them at another project. |

`historical-recovery` and `team-sharing-legacy-restore` matter only while backups in the older formats are kept.

`pnpm test` (the unit tests) is not run by any workflow; it remains part of the local checks before a release.
