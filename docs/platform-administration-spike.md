# EdenForge v2.2 — Platform Administration: technical spike

Status: 2026-12-12. Follows `platform-administration-discovery.md` and its independent review (accepted with conditions; spike only). Nothing implemented. No database, Production system, provider API or real player data was touched. Returns for independent review before any implementation.

> **Followed by `platform-administration-experiments.md`**, which holds the observed results of the two authorized experiments, the final finding dispositions, the capability-5 contract and the revised roadmap. Section 12's authorization request is fulfilled and closed; "unverified" items on Neon Auth access and the admin role are answered there.

## 1. Provenance

- Repository: `origin` fetched; `origin/main` = `872cf0414ebfd60cbd0f856c55d9bfc914ee8522`. Worktree `EdenForge-admin-discovery`, branch `docs/platform-administration-discovery`, created from that commit. No other worktree was modified. The original untracked discovery document remains in the old checkout; a copy is in this worktree.
- Evidence classes used below:
  - **[code]** read in this repository at the commit above, with file and line.
  - **[pkg]** read in the installed `@neon/auth` 0.8.2 and Better Auth 1.7.29 client sources. This shows what the client library does, not what Neon's managed server is configured to do.
  - **[docs]** public Neon, Better Auth or Vercel documentation fetched today.
  - **[unverified]** not established; needs the experiment in section 12.
- **No experiment was executed.** Every finding is from source or documentation. Nothing here is a measured result.
- Historical release documents were not used to infer the current deployment state.

## 2. Disposition of review findings

When this spike was written, the text of F-ADMIN-01 to F-ADMIN-04 had not been supplied, so the table below maps to the conditions the review stated rather than to identifiers. The four finding texts arrived with the next review and are reproduced verbatim in `platform-administration-experiments.md`, Appendix A, with their latest dispositions in its section 4.

| Review condition                                                                                                 | Disposition                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do not select the sidecar solely to avoid a capability migration                                                 | **Accepted; recommendation reversed.** Section 6 recommends a new capability and artifact version. The sidecar survives only as a carrier for changes made after a cut.                                     |
| Do not assume `withCollectionSession` alone covers enforcement                                                   | **Confirmed as a gap in the discovery.** It does cover every authenticated database operation, but not the public resolvers, and it cannot enforce per-command rules. Section 7 moves enforcement into SQL. |
| Do not claim password rotation ends established connections; do not treat session times as recent authentication | **Accepted; both claims withdrawn.** Section 5. Step-up is not recommended because the provider cannot prove it.                                                                                            |
| Admin MVP must not gate the beta; no irreversible web actions                                                    | **Accepted.** Request delete is removed from the web scope. Section 10 separates A0 and the beta from the admin increments.                                                                                 |

## 3. Spike 1 — Neon Auth and account registry

| Question                                     | Finding                                                                                                                                                                                                                                                                                           | Class          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Is the user schema in the database?          | Yes: `neon_auth.user`, `.session`, `.account`, `.verification`; documented as "queryable with SQL". Documented `user` columns: `id`, `email`, `emailVerified`, `createdAt`.                                                                                                                       | docs           |
| Can a restricted role read selected columns? | Not documented: schema owner, whether column grants work, whether they survive Neon's managed upgrades.                                                                                                                                                                                           | unverified     |
| Is writing to it supported?                  | Not stated. Neon creates and upgrades the tables, so treat as read-only.                                                                                                                                                                                                                          | docs, inferred |
| Server API for user metadata                 | `getSession` returns `user.createdAt` and `session.createdAt/updatedAt/expiresAt`. Listing users exists only as `admin.listUsers`, which needs an end-user cookie whose Neon Auth role is `admin`. The Neon management API has create, delete and set-role, but no list.                          | pkg, docs      |
| Registration pause                           | `disable_sign_up` exists for email and password only. Nothing equivalent is documented for Google. The supported route is the blocking `user.before_create` webhook: it fires only when a new user row would be created and can reject it. If the endpoint is unreachable, **all sign-ups fail**. | docs           |
| New versus returning account                 | Trustworthy: the `user.created` webhook, or `user.createdAt`. `newUserCallbackURL` is forwarded but is only a redirect anyone can visit, so it is not a signal. Comparing `user.createdAt` with `session.createdAt` is a heuristic.                                                               | docs, pkg      |
| Fresh authentication time                    | None exists. A session has only created, updated and expiry times. Refresh updates the same row, so `session.createdAt` is when that session was created. Nothing exposes Google's `auth_time`, and the user can strip `prompt` or `max_age` from the redirect.                                   | pkg            |
| Session revocation                           | Every revocation and ban call needs a cookie (the user's own, or a Neon Auth admin's). No cookie-less revoke exists in the management API. The SDK's cached cookie can keep a revoked session valid for up to 60 s, but `verifiedAccount()` bypasses that cache.                                  | pkg, docs      |

Conclusions:

- **Do not use Neon Auth's admin role or ban as EdenForge's authority.** It can be assigned from the Neon console or by API key, outside the database EdenForge reviews, and it needs a cookie-bearing admin to operate. EdenForge enforces sanctions itself, per request; provider-side session revocation is unnecessary.
- **Registered users**: read `neon_auth.user` (`id`, `createdAt` only) through one SECURITY DEFINER function granted to the admin role, never to `edenforge_runtime`. Feasible only if the experiment confirms the grant. Email is not needed and should not be read.
- **First-seen registry** (fallback, and useful regardless): one row per account at its first authenticated database transaction after the feature ships. It undercounts: accounts that signed in but never opened a Cloud feature, and everything before instrumentation, are missing. It must be labelled "accounts seen", not "registered".
- **Registration pause** is possible only through the webhook, which adds a public endpoint whose outage blocks every sign-up. Recommendation: do not build it for the MVP. The cheaper control is pausing publication (section 7); the emergency control remains removing the Google provider in the Neon console.

## 4. Spike 2 — administrative authorization

Recommendation unchanged in shape: a dedicated `edenforge_admin` login role plus an `administrators` table, with these properties.

| Requirement                                | Design                                                                                                                                                                                                                                                                                                 | Proof method                                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| No admin table access from the player role | New tables: forced RLS, no policy and no grant for `edenforge_runtime`; admin functions `REVOKE ALL … FROM PUBLIC` then `GRANT EXECUTE` to `edenforge_admin` only (functions are executable by PUBLIC by default, so the revoke is essential).                                                         | Extend `db:verify` to assert grants; integration test calls each function as runtime and expects denial                        |
| Bounded functions                          | One SECURITY DEFINER function per action, fixed `search_path`, typed arguments, hard row limits on reads. No dynamic SQL, no generic query.                                                                                                                                                            | Review; test of limits                                                                                                         |
| Trusted actor identity                     | The server sets `edenforge.user_id` from `verifiedAccount()` (fresh provider check, cache bypassed) — the same trust the player path uses [code `collection.ts:46`]. `admin_actor()` requires `session_user = 'edenforge_admin'` and a live `administrators` row.                                      | Test with wrong role, missing row                                                                                              |
| Fresh authority                            | `admin_actor()` runs inside every function call. Authority is a row, not connection or session state.                                                                                                                                                                                                  | Revoke mid-session, next call refused                                                                                          |
| Revocation with pooled connections         | CLI sets `revoked_at` on the row. It takes effect on the next transaction of any connection, pooled or not, and of any browser session.                                                                                                                                                                | Same test through the pooler                                                                                                   |
| No self-promotion, no impersonation        | No function writes `administrators`. No function accepts an actor argument or acts as another account.                                                                                                                                                                                                 | Catalog assertion                                                                                                              |
| Command identity                           | `admin_actions` (the audit log) has unique `(admin_id, command_id)`, a fingerprint of action, target and input, and the stored outcome. Same fingerprint returns the stored outcome; a different one is `command-conflict`. **Authority is checked before the replay lookup**, unlike player receipts. | Replay and conflict tests                                                                                                      |
| Audit in the same transaction              | The audit insert is inside the function. A refusal is returned as a result, not raised, so refused attempts are also recorded.                                                                                                                                                                         | Test that a rolled-back action leaves no audit row and no state                                                                |
| Bootstrap and emergency revoke             | `db:admin grant                                                                                                                                                                                                                                                                                        | revoke <account-id>`as migration owner from the trusted machine. An empty`administrators` table disables every admin function. | CLI test |

What is not claimed:

- Resetting the `edenforge_admin` password does not end established connections. The row revoke is the control; the password reset only stops new logins. Whether the owner role can also force-terminate that role's sessions on Neon is **unverified**.
- A server compromise that holds both connection strings can set any account id on either connection. The separate role does not prevent that. It bounds the damage to the admin function set: reversible sanctions and restrictions and bounded reads of already-published content, all audited, with no private data, no deletion and no schema change. Emptying `administrators` by CLI removes even that without a redeploy.
- **No step-up is recommended.** The provider cannot prove recent credential entry, and the MVP has no irreversible web action that would need it. The administrator's Google account security is the real control, and Managed Neon Auth has no MFA.

## 5. Spike 3 — administrative recovery

Facts that decide this [code]:

- Backup and `requireEmpty` use hard-coded table lists; unknown tables are skipped silently (`sharing-recovery.ts:45-52, 792-804`).
- A latest-cut restore ends in state `disabled`, in which **all three public resolvers are open** (`0005:105-111`, `0011:34-49`, `0013:237-243`). An older-cut restore ends in `restore-blocked` with a pending flag that only a maintenance command can clear (`sharing-recovery.ts:1186-1192`, `0013:34-35, 56-59`); resolvers are closed in that state.
- An old runtime fails closed against a database whose capability it does not know, and old tooling refuses it before reading (`0013:81-98`, `capability.ts:6-8`, `sharing-recovery.ts:406-412`). This guard keys on the capability number and nothing else.
- Custody is a signed external file with a forward-only high-water mark, strictly validated (`recovery-custody.ts:64-122`).

### Alternatives

- **A. v4 plus signed sidecar.** Admin tables stay outside the cut; a separate artifact carries them.
- **B. Capability 5 and recovery v5.** Admin state tables join the cut, the purge lists and the empty-target check.
- **C. Durable register with mandatory reconciliation.** A sequence-numbered record of admin actions that must be reconciled before an installation opens.

| Failure mode                                        | A. Sidecar                                                                                                     | B. Capability 5                                                               | C. Register                                             |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------- |
| Crash between sanction and export                   | Action lost on restore                                                                                         | Lost only if after the last cut                                               | Same as its storage: in-database is lost, external is A |
| Missing sidecar                                     | Restore proceeds on v4 and ends `disabled` with resolvers open: **silent exposure** unless a new gate is added | Not applicable; state is in the cut                                           | Needs a gate                                            |
| Authentic but outdated artifact                     | Accepted unless custody tracks a sequence                                                                      | Custody already classifies the pair                                           | Needs a sequence                                        |
| Atomicity with content                              | None; two artifacts from two moments                                                                           | One snapshot                                                                  | None                                                    |
| Restore with pre-administration tooling or checkout | **Accepted.** v4 tooling restores v4 artifacts into a schema with no admin tables; nothing refuses             | **Refused** by version and capability                                         | Accepted                                                |
| Deployment rollback to a pre-administration build   | Runs normally against capability 4; any enforcement written in TypeScript disappears                           | Old runtime fails closed (503)                                                | As A                                                    |
| Account deletion                                    | Needs separate handling                                                                                        | Purge lists and the "deleted account survived restore" check extend naturally | Separate                                                |
| Actions after the selected cut                      | Carried if exported                                                                                            | **Not carried**                                                               | Carried if external                                     |
| Cost                                                | Low to build; procedural safety                                                                                | A second bridge release sequence; strict schema, purge and test updates       | Medium, and duplicates A or B                           |

### Recommendation: B, plus a reconciliation hold, plus a small delta export

1. **Capability 5 and recovery v5.** Sanctions, content restrictions, platform settings and the audit log are in the cut. This is the only option under which pre-administration tooling and runtimes refuse the installation by construction, which the invariant requires. It is recommended for that reason, not for symmetry.
2. **Every restore ends held.** Extend the existing `restore-blocked` plus pending-flag mechanism with an administrative reconciliation flag set by every v5 restore, latest or older. Resolvers and writes stay closed until the operator runs a reconcile command. This closes the gap B alone leaves: restrictions applied after the cut.
3. **Delta export.** A signed, sequence-numbered export of current admin state, taken by CLI after a moderation session without a write pause, with its sequence recorded in custody. Reconcile applies the newest one (last state per target wins; idempotent) and refuses one older than custody's mark. ~~If none exists newer than the cut, the operator must explicitly attest that there is nothing to reapply.~~ **Superseded by F-ADMIN-01:** an explicit nothing-to-reapply decision must not substitute for establishing the latest available administrative authority. See the experiments document, section 5 ("Missing or stale record").
4. **`administrators` is never restored.** A restore leaves it empty and the owner re-grants by CLI, so a revoked administrator cannot return from an older cut.
5. **No new column on any existing backed-up table.** All admin state is in new tables; resolvers and guards change by function replacement.

Residual, stated plainly: an action taken after the last delta export and before a disaster is lost, as is every other write in that interval. The hold makes that loss visible and forces a decision; it cannot recover the action. With a single owner who is both administrator and operator, exporting after each moderation session is the practical mitigation.

Other evaluated points:

- **Multiple actions on one target**: state tables hold the current row per target; history is in the audit log.
- **Audit and receipts**: the audit log doubles as the command receipt and is restored in full, unlike player receipts.
- **Fencing and isolation**: unchanged. Production is never fenced; reconciliation happens on the restored target while it is held and before traffic is pointed at it.
- **Demonstrable locally without a database**: custody extension (sequence, refusal of stale exports) in the style of `tests/recovery-custody.test.ts`; artifact signing and strict parsing. **Needs a disposable database**: restore into a fresh target, the hold, purge with admin rows, old-runtime refusal. These need prototype code and belong to the first implementation increment's rehearsal, under the existing disposable-QA guard.

## 6. Spike 4 — enforcement

### Where enforcement must live

- `withCollectionSession` does wrap every authenticated database operation [code, verified route by route], so it is the right place to read account standing and return a clear error.
- It is not sufficient: the three public resolvers bypass it, and per-command rules (publish versus withdraw) cannot be decided there.
- **The authoritative checks go in SQL**: resolver functions, and triggers or command functions on the publication tables. This keeps them in force whatever application build is deployed.
- Ban: checked in `withCollectionSession` and in `strategy_actor()` (`0013:245-251`), next to the existing deleted-account check.

### Matrix

"Restricted" means an administrative restriction on the target item. "Paused" means the publication pause for that feature. Administrative link revocation in the web MVP **is** a restriction on the link (or, for requests, on the request id); the admin never sets `revoked_at`, which stays the owner's irreversible act.

| Class                            | Operations                                                                                 | No sanction         | Suspended                      | Banned                     | Target restricted                  | Paused                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------ | ------------------- | ------------------------------ | -------------------------- | ---------------------------------- | ---------------------------------------------------------- |
| Anonymous read                   | Resolve `/s`, `/t`, `/r`                                                                   | Allowed             | Owner's standing has no effect | No effect                  | 404, identical to missing          | Unaffected (separate resolution pause returns unavailable) |
| Private read                     | Collection, teams, own links, own requests, own contributions                              | Allowed             | Allowed                        | Refused, with contact path | Allowed; item shown as restricted  | Allowed                                                    |
| Private write                    | Collection sync; teams create, edit, delete, duplicate, copy-guest; seen and save markers  | Allowed             | Allowed                        | Refused                    | n/a                                | Allowed                                                    |
| Publication                      | Collection link create; team link create-cloud and create-guest; request create and reopen | Allowed             | Refused                        | Refused                    | Reopen refused                     | Refused                                                    |
| Public content edit              | Request edit, refresh, replace, extend, link re-derivation                                 | Allowed             | Refused                        | Refused                    | Refused                            | Allowed                                                    |
| Requester moderation             | Hide, restore, block, unblock                                                              | Allowed             | Allowed                        | Refused                    | Allowed                            | Allowed                                                    |
| Contribution                     | Proposal submit, revise                                                                    | Allowed             | Refused                        | Refused                    | Refused, as "not accepting"        | Refused                                                    |
| Report                           | New report                                                                                 | Allowed             | Refused                        | Refused                    | Allowed                            | Allowed                                                    |
| Withdrawal, revocation, deletion | Proposal withdraw; link revoke; request close and delete                                   | Allowed             | Allowed                        | Refused (support path)     | Allowed                            | Allowed                                                    |
| Import or copy                   | Import shared team; import proposal                                                        | Allowed             | Allowed                        | Refused                    | Refused; existing copies untouched | Allowed                                                    |
| Administrative                   | Sanction, restrict, restore, pause                                                         | Administrators only | —                              | —                          | —                                  | —                                                          |

### Evasion paths found in the code, and the rule for each

| Path                             | Current behaviour [code]                                                                                                                          | Required rule                                                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reopen                           | Operator `close` can be undone by the owner (`takedown.ts:15`)                                                                                    | Restriction is separate state; reopen refuses while restricted                                                                                                                                           |
| Edit, refresh, extend            | Allowed on closed and expired requests, no status check (`0015:503-614`)                                                                          | Refuse while restricted                                                                                                                                                                                  |
| Link replacement                 | Rotates the digest (`0015:553-558`)                                                                                                               | Restriction is keyed by request id, and replace refuses while restricted                                                                                                                                 |
| Link re-derivation               | No status check (`service.ts:346-375`)                                                                                                            | Refuse while restricted                                                                                                                                                                                  |
| Recreate under the same id       | Blocked already by the deletion tombstone (`0015:504-507`)                                                                                        | None needed                                                                                                                                                                                              |
| Command replay                   | Stored result returned before request-level checks (`0015:494-501`)                                                                               | Acceptable: a replay writes nothing. Team link create replay re-derives the token (`service.ts:302-326`) and must also refuse a restricted link                                                          |
| Import of a restricted team link | Re-resolved inside the transaction under owner and digest locks (`teams.ts:342-365`)                                                              | Resolver check covers it                                                                                                                                                                                 |
| Import of a proposal             | No lock on the request, and request status is ignored (`teams.ts:249-318`; the query is `savableProposal`, `strategy-requests/review.ts:258-287`) | Add the restriction check; the importer is the request owner, whose account lock is already held                                                                                                         |
| Guest paths                      | `copy-guest` and `create-guest` accept client-supplied content                                                                                    | Cannot be prevented: someone who viewed a link before restriction can keep it privately or republish it as their own. That republication is a new publication by that account and is handled by sanction |
| Collection link resolver         | No owner check at all (`0005:105-111`)                                                                                                            | Add the restriction check                                                                                                                                                                                |

### Concurrency

- A sanction or restriction takes the fence lock shared, then the target owner's account lock **exclusive**, then the item lock (team link digest 983048, request 983050 and the row). This is the purge and takedown order [code `takedown.ts:33-35` fence, `73-81` account lock, request lock and row].
- Every player command holds its own account lock shared for the whole transaction, so a racing command either commits first or starts after and sees the new state.
- A contribution holds the request owner's account lock shared and the request row, so it is serialised against a restriction on that request.
- The team resolver holds the owner and digest locks shared. The collection and request resolvers take no owner lock; each is a single statement, so a resolve already running may complete once. That window is one statement long and is accepted.

## 7. Spike 5 — analytics and privacy

| Metric                        | Definition and denominator                                                       | Source                                | Retention and freshness             | Privacy                                              | Status                                             |
| ----------------------------- | -------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------- | ---------------------------------------------------- | -------------------------------------------------- |
| Registered users; new per day | Rows in `neon_auth.user` by `createdAt`                                          | Admin-only function, id and date only | Live                                | Counts only; no email read                           | Feasible if the grant experiment passes            |
| Accounts seen                 | First authenticated Cloud transaction since instrumentation                      | New first-seen table                  | Permanent, one date per account     | Lower bound, labelled as such                        | New instrumentation                                |
| Daily and weekly active       | Distinct accounts with an authenticated transaction per UTC day, over registered | New per-account-per-day row           | Raw rows 35 days, then daily totals | No IP, no path                                       | New instrumentation; one write per account per day |
| Collection adoption           | Accounts with a collection revision, over registered                             | `collection_revisions`                | Live                                | Count                                                | Available now                                      |
| Cloud Team Builder adoption   | Accounts with at least one team; teams per account                               | `teams`                               | Live                                | Count                                                | Available now; no creation date exists             |
| Public links                  | Active, revoked, expired per type; created per day                               | Share tables                          | Live                                | Count                                                | Available now                                      |
| Link views                    | Resolver calls per day and type                                                  | New counter                           | Daily totals                        | No token, digest or IP stored                        | New instrumentation                                |
| Requests and contributions    | By status; proposals per request; contributors over registered                   | Strategy tables                       | Live                                | Count                                                | Available now                                      |
| Popular characters            | Owned forms across accounts, shown only above a minimum account count            | `collection_forms` aggregate          | On demand, cached                   | Aggregate of private data: owner decision            | Feasible                                           |
| Team compositions             | Characters appearing together in **published** teams only                        | `team_shares` projections             | On demand                           | Public content only                                  | Feasible; private-team aggregates not recommended  |
| Moderation and reports        | Counts by action, reason, outcome                                                | New admin tables                      | Live                                | Count                                                | With A3 and A5                                     |
| Database size                 | `pg_database_size`                                                               | Database                              | Live                                | None                                                 | Available now                                      |
| Provider usage                | Compute, transfer, function usage                                                | Provider consoles                     | Manual                              | —                                                    | Link out; no provider keys in the app              |
| Anonymous traffic             | Page views                                                                       | Vercel Web Analytics                  | 1 month                             | Daily-rotating hash, no cookie identifier documented | See below                                          |

Anonymous traffic [docs]: Vercel Web Analytics is free on Hobby up to 50,000 events a month across all projects, and collection simply pauses above that. Route-level data needs the `@vercel/analytics` package, which is a new dependency and a CSP change. Share tokens are in the URL fragment and are not sent. Without it, Hobby gives no per-path breakdown, 12-hour observability and 1-hour logs, which is not enough. This is an owner decision, and it requires a privacy-notice entry.

## 8. Remaining owner decisions

| #   | Decision                                             | Recommendation                                                                                                                                                                                                                                                                             | Alternative                                              |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| R1  | Recovery architecture                                | Capability 5 and recovery v5, held restore, delta export                                                                                                                                                                                                                                   | Sidecar only, accepting that old tooling does not refuse |
| R2  | Registration pause                                   | Not in the MVP; rely on publication pause and the console provider switch                                                                                                                                                                                                                  | Build the blocking webhook and accept its outage risk    |
| R3  | Registered-user source                               | Admin-only function over `neon_auth.user`, pending experiment                                                                                                                                                                                                                              | First-seen registry only, labelled as a lower bound      |
| R4  | Ban and private reads                                | Banned accounts are refused all Cloud API use; data requests go through support                                                                                                                                                                                                            | Allow read-only access while banned                      |
| R5  | Suspended accounts and existing public content edits | Refuse edits, refresh, replace and extend; allow close, revoke, delete                                                                                                                                                                                                                     | Allow edits                                              |
| R6  | Popularity from private collections                  | Allow with a minimum-count threshold                                                                                                                                                                                                                                                       | Public content only                                      |
| R7  | Vercel Web Analytics                                 | Defer until after the beta                                                                                                                                                                                                                                                                 | Enable now with the package                              |
| R8  | Audit retention                                      | Indefinite, with account ids reduced to digests on deletion                                                                                                                                                                                                                                | Fixed period                                             |
| R9  | Beta-time takedown of a team or collection link      | Add a small operator CLI (irreversible, mirrors the request takedown). **Superseded in two details:** it is a separate increment, not part of A0, and it identifies the link by share id or report reference, never by the reported link itself (`platform-administration-r9-contract.md`) | Rely on account purge or the feature flag                |
| R10 | Disposable experiment                                | Approve section 12                                                                                                                                                                                                                                                                         | Proceed on documentation only and accept the risk in R3  |

**Decided since (owner, 2026-12-13):** R1 yes, conditional on recovery evidence; R4 yes; R5 yes; R9 yes as a separate increment; R2 not in the MVP; R10 fulfilled. R3 was resolved by experiment. The decisions as given are in the experiments document, section 13.

R9 exists because today there is no operator action for a single team or collection link: the only tools are purging the whole account or switching the feature off.

## 9. Revised roadmap

Two tracks, independent of each other.

**Track 1 — controlled beta (does not depend on administration)**

A0, policy and beta readiness:

- Privacy notice: what is stored for Guest and Cloud use, Google sign-in data, public links and what they expose, YouTube loading only on play, retention, deletion route, contact.
- Community guidelines: what may be published in teams, requests, proposals and video links; consequences.
- Contact and reporting channel: one address or form linked from the footer and from `/t` and `/r`; no in-app queue.
- Readiness checklist: Google OAuth consent screen in production for external users with the correct app name, domain and policy links; emergency procedures rehearsed (firewall write pause, request takedown, account purge, rollback, feature flags); a current checkpoint; the daily monitoring check; the R9 decision.
- Acceptance: pages reachable signed out, linked from every public page, keyboard and small-screen checked; checklist signed by the owner.

**Track 2 — administration (required before broader growth)**

| Increment | Content                                                                                                                                                                           | Review boundary                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A1        | Bridge runtime and v5 tooling; capability 5 migration with admin tables, `edenforge_admin`, CLI bootstrap, audit log; held restore and reconcile; route gate; count-only overview | Security and recovery, with a disposable restore rehearsal                     |
| A2        | Read-only users and public content listings                                                                                                                                       | Privacy                                                                        |
| A3        | Sanctions and restrictions with SQL enforcement per the matrix; player-side notices                                                                                               | Security; every row of the matrix tested, including each evasion path and race |
| A4        | Publication and resolution pauses                                                                                                                                                 | Standard                                                                       |
| A5        | Signed-in reports and queue                                                                                                                                                       | Privacy                                                                        |
| A6        | Activity and popularity                                                                                                                                                           | Privacy, if approved                                                           |

Change from the discovery: recovery moves into A1, because no administrative state may exist in Production before the installation can restore it safely.

~~Minimum before the controlled beta: A0 only.~~ **Superseded:** the beta was announced on 2026-12-12; A0 is an improvement to a live beta, not a gate. Minimum before broader promotion: A1, A3 and A5.

## 10. Design handoff readiness

Not ready to send. It becomes ready once R1, R4, R5 and R9 are decided, because they change screens. Changes already certain against the earlier brief:

- Remove every irreversible action and the typed-confirmation dialog from the admin application.
- Add an installation-held state (reconciliation pending) to the admin shell.
- Add player-side states: suspended notice with end date, banned screen with contact path, "restricted by EdenForge" on the owner's own item, refused publish during a pause.
- Add the report dialog on `/t` and `/r` and its signed-out state.
- Add the two policy pages and the footer links (A0, can be designed first).
- Overview distinguishes "registered" from "accounts seen" and labels each count with its source.
- Audit entries show refused attempts as well as completed ones.

Everything else in the earlier brief (navigation, tables, queue, controls, accessibility, EdenForge Design System 2.0 with quieter treatment) stands.

## 11. Isolated-resource authorization request

One request, for the two questions documentation cannot answer.

- **Resource**: one new branch in the existing disposable QA Neon project, marked with the existing disposable-QA comment convention, with Managed Neon Auth enabled on that branch only. No Production project, no Vercel deployment, no Google credentials.
- **Experiments**, synthetic users created through the provider's own test path:
  1. List `neon_auth` tables, columns and owner; attempt a column-limited grant to a throwaway role and a SECURITY DEFINER read from the migration owner.
  2. Create an `edenforge_admin`-style role with execute-only grants on one dummy function; confirm the runtime-style role is denied; confirm a row-based revoke takes effect on an already-open pooled connection; observe what a password reset and a forced session termination actually do.
- **Not included**: the registration webhook (needs a public endpoint and a Google client; only worth doing if R2 chooses the webhook) and any recovery rehearsal (needs prototype code; belongs to A1).
- **Cost**: none in money. One of the project's ten branches and a few minutes of compute.
- **Cleanup**: delete the branch and record it, as in the existing rehearsal log.
