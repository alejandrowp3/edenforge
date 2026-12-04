# Cloud release operations

## Before enabling Cloud Mode

1. In a disposable branch restored from **development**, verify the schema, a synthetic collection and a hosted share. Rehearse rollback to the guest-only release while leaving the database schema in place. Verify the guest catalog and local copy, then return to the candidate and check the same cloud revision. The project's six-hour Neon history window is short-term recovery. Keep an encrypted backup with a documented retention period and test restoring it separately. Reapply completed account deletions before exposing restored data.
2. Verify the production branch, direct endpoint and database separately from development. Set the migration owner's `EDENFORGE_MIGRATION_DATABASE_URL` only in the operator session. Confirm a recoverable backup, run `pnpm db:migrate` in order, then `pnpm db:seed`. Check runtime grants and RLS with the separate pooled `EDENFORGE_DATABASE_URL`. Keep the direct secret out of the deployment. For application rollback, the guest-only release can run with the additive migrations left in place. Avoid rolling back to a cloud build that predates the deletion fence while a deletion is in progress.
3. Build and run with production `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` and the exact HTTPS `NEON_AUTH_APP_ORIGIN`. Use the pooled runtime URL. Verify Google with an authorized account, including the actual callback, trusted origin, HTTPS cookie attributes, refresh, switch, logout and revocation. Leave `NEON_AUTH_DISCORD_ENABLED=false` until Discord has been configured and verified.
4. Check application 5xx, resolver 429s and Neon compute, storage and egress during rollout. Error events should contain a fixed operation name and status only. Keep URLs containing fragments, headers, database errors and player payloads out of telemetry. If error or traffic budgets are exceeded, tighten the route-specific edge rule, temporarily block resolution at the edge, or roll the application back to guest-only while investigating.

## Public resolver budget

Vercel documents one fixed-window rate-limit rule per Hobby project with IP and JA4 counting keys and one million included allowed requests. On the actual project, verify availability, remaining rule capacity and the plan cap. Before hosted links go public, configure that rule for `POST /api/shares/resolve`, starting at 30 requests per 60 seconds per IP, and verify HTTP 429 on a disposable deployment. The service also limits each warm instance to 30 requests per identified IP and 240 total per minute. Local environments use a shared local bucket. The in-process response is 429 with `Retry-After: 60`. Instance limits reset on restart and do not combine across instances. The edge IP rule shares counters across instances but does not create an aggregate Neon budget across different IPs. Use platform usage and the Neon dashboard to detect rising lookup volume. Verified token lookups still consume a database connection and indexed read. Check [Vercel rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) and [Neon plan limits](https://neon.com/docs/introduction/plans) before launch.

## Account deletion

Users can open a GitHub issue asking for a private account-deletion contact. They should leave email addresses, account IDs and credentials out of the public issue. The operator verifies account control over the private channel, then identifies the exact Auth user ID and verifies that the direct database and Auth branch match.

1. Run `pnpm db:purge-account <auth-user-id> <direct-database-host> <database-name>` with the migration owner. The transaction fences new application requests, removes the account's shares, collection and revision, and leaves a one-way digest of the account ID to block stale sessions.
2. Run `neon neon-auth user delete <auth-user-id> --project-id <project-id> --branch <branch-id>` under the operator's scoped Neon CLI login. This provider step is separate from the application transaction. If it fails, the fence remains active and rerunning the application purge is safe. Use [Neon's managed user deletion](https://neon.com/docs/cli/neon-auth#user-delete) to finish the identity step. An already absent identity satisfies it after verification.
3. Verify that old hosted links return the generic unavailable response and existing sessions cannot access private endpoints. Previously downloaded exports, legacy self-contained links, guest copies and visitor copies remain outside the operator's control. Encrypted backups and Neon restore history can still contain older rows until their retention expires. Protect restores while replaying the deletion ledger.

## Development regressions

Requires `.env.auth-development.local` and `.env.neon-development.local` (development Auth and the `edenforge_test` database; both git-ignored). From the repository root:

1. `node tests/browser/serve.mjs 3241 --build` builds with development Auth and starts the candidate on a localhost port. Auth variables are read at build time, so a build without them disables Cloud Mode. Stop only the process you started.
2. `node --env-file=.env.neon-development.local tests/browser/prepare-sessions.mjs` creates four random synthetic accounts and owner-only storage states in `.playwright-cli/`.
3. `node tests/browser/run.mjs <script> http://localhost:3241`, where `<script>` is `reviewed-revisions`, `pending-cloud`, `progression-and-privacy` or `account-transition`. The runner opens one named session, loads the matching state, runs the script and closes only that session. A failing script prints its error and exits 1.

Scripts read the origin from the page and refuse non-local hosts. Synthetic accounts remain in the development Auth branch; remove them with the managed user deletion procedure below.

## Neon Auth identity deletion check

`tests/sharing-api.integration.ts` performs the managed Auth deletion only when `EDENFORGE_TEST_NEON_PROJECT_ID` and `EDENFORGE_TEST_NEON_PROFILE` are set. The operator first signs in with `npx neonctl@9.13.0 auth --profile <name>`, then runs the test with both variables. Without them the test skips that step and says so.

## Edge rule for the public resolver

The Vercel CLI supports a route-scoped rate-limit action. Prepare the rule disabled, review it, then enable it. Do not create it on the live project without the owner's approval:

```
vercel firewall rules add "Resolve share links" --no-enable   --condition '{"type":"path","op":"eq","value":"/api/shares/resolve"}'   --condition '{"type":"method","op":"eq","value":"POST"}'   --action rate_limit --rate-limit-window 60 --rate-limit-requests 30   --rate-limit-keys ip --rate-limit-algo fixed_window --rate-limit-action deny --yes
```

On the actual project (checked 2026-12-04 with the CLI) there are no custom rules and the plan is Hobby. Rule capacity and the HTTP 429 behavior are unverified until the rule is created on a disposable deployment. The edge rule runs before the function, so the in-process limiter only sees traffic that passes it; keep both. Distributed traffic from many IPs still reaches Neon.

## Monitoring without paid drains

Use the Vercel dashboard and `vercel logs --level error` (or the Logs page) filtered for these fixed events: `edenforge.collection.read_unavailable`, `edenforge.collection.write_unconfirmed` and `edenforge.shares.resolve_unavailable`. Revision conflicts are visible as 409 responses and uncertain commits as write_unconfirmed. Resolver 429s appear in the firewall and request logs. Neon compute, storage and egress are read in the Neon console. Alerting is not automated on the free plan: check these daily during the first week, and ask before adding a paid drain or alert integration.

## Open release gates

These are not verified by the repository tests and need operator evidence before Cloud Mode is enabled:

- Real Google OAuth on the production origin: callback, trusted origin, HTTPS cookies, refresh, switch, logout.
- Edge rate-limit rule for `POST /api/shares/resolve` on the actual Vercel project, with a 429 observed on a disposable deployment. Only the per-instance limiter is implemented and tested.
- A production migration rehearsal and an encrypted backup restore, separate from the development restore branch.
- Log drain or alerting for the fixed `edenforge.*` warning events.

CF-12 remains deferred. The review measured 644–671 ms for reads, 1,040–1,133 ms for writes and 261–281 ms for connection setup, with a 91 ms median warm pooled query and a 0.058 ms indexed digest lookup. The deletion fence adds an account-state check. Measure connection reuse or stateless resolution separately after release.
