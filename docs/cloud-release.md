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

Build and start the candidate with development Auth, `NEON_AUTH_APP_ORIGIN` set to the local origin and the runtime database URL on the `edenforge_test` database. A build made without Auth variables disables Cloud Mode, so the browser scripts cannot sign in. Use an unused port and a fresh named Playwright CLI session. Then run `playwright-cli -s=<name> state-load .playwright-cli/remediation-A.json` (or `-B`, `-account-A`), `goto` the origin and `playwright-cli -s=<name> run-code --filename=tests/browser/<script>.js`. Each script hardcodes its port; edit the `origin` constant to match. Scripts: `reviewed-revisions` (A), `pending-cloud` (B), `progression-and-privacy` (A), `account-transition` (account-A and account-B). Synthetic storage states stay in `.playwright-cli/`, outside Git.

## Open release gates

These are not verified by the repository tests and need operator evidence before Cloud Mode is enabled:

- Real Google OAuth on the production origin: callback, trusted origin, HTTPS cookies, refresh, switch, logout.
- Edge rate-limit rule for `POST /api/shares/resolve` on the actual Vercel project, with a 429 observed on a disposable deployment. Only the per-instance limiter is implemented and tested.
- A production migration rehearsal and an encrypted backup restore, separate from the development restore branch.
- Log drain or alerting for the fixed `edenforge.*` warning events.

CF-12 remains deferred. The review measured 644–671 ms for reads, 1,040–1,133 ms for writes and 261–281 ms for connection setup, with a 91 ms median warm pooled query and a 0.058 ms indexed digest lookup. The deletion fence adds an account-state check. Measure connection reuse or stateless resolution separately after release.
