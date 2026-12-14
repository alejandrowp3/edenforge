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

## Not covered yet

| Suites | Why |
| --- | --- |
| `recovery`, `cloud-teams-recovery`, `team-sharing-foundation`, `team-sharing-legacy-restore` | Rehearse past migrations: they need an older schema or a checkout of an older release. |
| `strategy-requests-*`, `operator-revoke*` | Refuse to run without a Neon QA attestation. They need a local mode designed, not a guard switched off. |
| `cloud-api`, `sharing-api`, `team-sharing-runtime`, signed-in browser suites | Need managed Neon Auth. |

The managed Auth case inside `database.integration.ts` is reported as skipped.
