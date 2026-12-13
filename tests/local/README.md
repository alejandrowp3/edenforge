# Local database tests

```powershell
pnpm test:local                                      # every verified suite
pnpm test:local tests/cloud-teams.integration.ts     # one suite
```

Needs Docker on this machine (a remote Docker context is refused). Each suite gets a fresh PostgreSQL 17 on a
loopback port, migrated and seeded, which is removed afterwards. Each run has its own Compose project, so several
can run at once. A run that is killed outright cannot clean up: `docker compose ls` shows what it left, and
`docker compose -p <name> -f tests/local/compose.yaml down --volumes` removes it. Nothing reaches Neon: database variables from your shell are discarded, the stand-in driver accepts only
the placeholder host, and production connection checks are unchanged.

## Not local yet

| Suites | Why |
| --- | --- |
| `recovery`, `cloud-teams-recovery`, `team-sharing-foundation`, `team-sharing-legacy-restore` | Rehearse past migrations: they need an older schema or a checkout of an older release. |
| `strategy-requests-*`, `operator-revoke*` | Refuse to run without a Neon QA attestation. They need a local mode designed, not a guard switched off. |
| `cloud-api`, `sharing-api`, `team-sharing-runtime`, signed-in browser suites | Need managed Neon Auth. |

The managed Auth case inside `database.integration.ts` is reported as skipped.
