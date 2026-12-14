# Database tests on a throwaway PostgreSQL 17

**GitHub Actions runs them** (`.github/workflows/database-tests.yml`): on pull requests and pushes to `main` that touch
what they test, or on demand from the Actions tab. Each suite gets its own PostgreSQL 17 service, and the workflow
holds no Neon or Production credentials. Docker on your own computer is **not** required.

Running them yourself is optional and needs Docker on this machine (a remote Docker context is refused):

```powershell
pnpm test:local                                      # every suite in suites.json
pnpm test:local tests/cloud-teams.integration.ts     # one suite
```

Each suite gets a fresh database on a loopback port, removed afterwards. Each run has its own Compose project, so
several can run at once. A run that is killed outright cannot clean up: `docker compose ls` shows what it left, and
`docker compose -p <name> -f tests/local/compose.yaml down --volumes` removes it.

Either way nothing reaches Neon: database variables from your shell are discarded, the stand-in driver accepts only
the placeholder host, and production connection checks are unchanged.

## The Strategy Request and revocation suites

On Neon they run only against a disposable EdenForge-QA branch, attested by the server (`scripts/disposable-qa`). That
is unchanged. `EDENFORGE_TEST_TARGET=disposable-postgres`, which the runner sets, is the other accepted target: the
placeholder hosts, the stand-in driver, a server that reports no Neon project or endpoint, and the marker from
`init.sql`. Three of them start `next dev`; under the same variable the Neon driver is left unbundled so that the
server uses the stand-in too. The test preload ends any process that opens a socket to `neon.tech`, so a server that
missed the stand-in fails its suite instead of answering 503.

CI runs every suite unless the only changes are suite files and Markdown.

## Not covered yet

| Suites | Why |
| --- | --- |
| `recovery`, `cloud-teams-recovery`, `team-sharing-foundation`, `team-sharing-legacy-restore` | Rehearse past migrations: they need an older schema or a checkout of an older release. |
| `strategy-requests-p5.rehearsal.ts` | A rehearsal with its own Neon-only host assertion, not an integration suite. |
| `cloud-api`, `sharing-api`, `team-sharing-runtime`, signed-in browser suites | Need managed Neon Auth. |

The managed Auth case inside `database.integration.ts` is reported as skipped.
