# EdenForge v2.2 — Platform Administration: experiment results and contracts

Status: 2026-12-13 (UTC). Third document in the series after `platform-administration-discovery.md` and `platform-administration-spike.md`. Two authorized experiments were run on one disposable QA branch, which has been deleted. No Production system was accessed. No product code, migration or deployment was made. Returns for independent review.

> **Updated 2026-12-13.** Section 4 carries the latest dispositions. Section 12 separates observed behaviour from proposals; section 13 records the owner's decisions and the accepted contract additions; Appendix A holds the original finding texts. Superseded passages are marked in place: the R9 input in section 7, the A0 handoff in section 9 and the unresolved list in section 10. Project, branch and endpoint identifiers of the deleted disposable environment have been removed.

EdenForge 2.1 is publicly announced and the beta is live. Nothing below is a precondition for that.

## 1. Experiment record

| Item                 | Value                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Project              | The existing EdenForge-QA Neon project (identifier withheld), Free plan, branch limit 10, 1 branch in use before                                                                                                                                                                                                                                                                     |
| Source branch        | `main`: checked before branching, 0 user tables, 0 rows, schema `public` only                                                                                                                                                                                                                                                                                                        |
| Disposable branch    | `admin-spike-disposable-20261212` (deleted), one 0.25 CU compute, pooler in transaction mode                                                                                                                                                                                                                                                                                         |
| Neon Auth            | Enabled on that branch only (Better Auth); two synthetic users created through the provider                                                                                                                                                                                                                                                                                          |
| Schema               | The 16 real migrations at `872cf04`, applied with the repository's own migrate script, so the real `edenforge_runtime` role and player tables were present                                                                                                                                                                                                                           |
| Experimental objects | Roles `edenforge_admin`, `x_auth_reader`, `x_public_probe`; tables `administrators`, `account_sanctions`, `admin_actions`; functions `admin_actor`, `admin_overview`, `admin_accounts`, `admin_sanction`. These are evidence, not product migrations                                                                                                                                 |
| Connections          | Real client connections through both the pooled and the direct host                                                                                                                                                                                                                                                                                                                  |
| Evidence             | `docs/measurements/admin-spike/`: both scripts and their raw output (66 + 5 observations). Scanned: no passwords, connection strings, tokens or keys. The only identifiers in the output are role names and the UUID of one synthetic account that was deleted with the branch. The scripts' host check now names a placeholder, so they cannot connect to any database as committed |

Not covered: the application server (session check to database actor), a real Google sign-in, and the Production owner role's attributes.

## 2. Experiment 1 — Neon Auth account metadata (observed)

| Question                                   | Observed                                                                                                                                                                                                                                                                             | Ref                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| Is the user table readable?                | Yes. The database owner read `id` and `createdAt` for both synthetic users.                                                                                                                                                                                                          | F1                 |
| Stable id and registration time?           | Yes. `user.id` is `uuid`; `createdAt` is populated for every row. EdenForge stores account ids as text, so comparisons need a cast.                                                                                                                                                  | F1, schema listing |
| Which roles can access it?                 | Schema and tables are owned by a Neon-managed role `neon_auth`. The database owner holds USAGE and SELECT with grant option on every table, plus a default grant for future tables. `edenforge_runtime` and a new role get "permission denied for schema".                           | E1.6, E1.7         |
| What else can the owner read?              | Everything: `session.token`, `account.accessToken/refreshToken/idToken/password`, `jwks.privateKey`, `verification.value`. The owner also has insert, update and delete on all nine tables.                                                                                          | E1.2               |
| Column-limited grant to a restricted role? | Works. `GRANT SELECT (id, "createdAt")` succeeded; that role could read those two columns and was denied `email`, `name`, `select *`, `session`, `account`, `jwks`, `verification`, `project_config` and any update.                                                                 | E1.3 to E1.5       |
| Bounded function instead?                  | Works with no grant at all on the auth schema. `edenforge_admin` was denied direct access but received `registered: 2` and a per-day series through a SECURITY DEFINER function; a list function returned only `id` and `registered_at` and capped 1000 requested rows at its limit. | E1.7 to E1.9       |
| Admin-plugin columns present?              | Yes: `user.role`, `banned`, `banReason`, `banExpires`; `session.impersonatedBy`. Unused by this design.                                                                                                                                                                              | schema listing     |

Conclusions:

- **Use the bounded function, not a grant.** Reading as owner is the documented path ("queryable with SQL"). Forwarding the grant to another role works today but relies on a Neon-managed ACL that no document promises; that is a compatibility risk with no benefit here.
- **Privacy.** The owner role can read credentials and signing keys, so every owner-owned function is high-trust code. Admin read functions must name only `id` and `createdAt`. Email and display name stay out of the first increment; if a later moderation screen needs them, add one separate function returning them for a single account id, and audit each call.
- **Registered users** = rows in `neon_auth.user`. This counts accounts created by any route and drops deleted ones. The first-seen registry is not needed for this number. If it is built later for activity, it remains a lower bound ("accounts seen") and must not be presented as registrations.
- **Never write to `neon_auth`.** The owner can, and Neon upgrades that schema.

## 3. Experiment 2 — execute-only admin role (observed)

| Required demonstration                        | Observed                                                                                                                                                                                          | Ref           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Runtime cannot execute admin functions        | Denied for all four, with the administrator's id set as actor                                                                                                                                     | E2.2, E2.6    |
| Runtime cannot touch admin tables             | Denied read and insert; no privilege in the catalog                                                                                                                                               | E2.5, E2.6    |
| Admin role cannot read or mutate admin tables | Denied select, insert (self-promotion), update, delete on all three                                                                                                                               | E2.7          |
| Admin role cannot reach player or auth tables | Denied on collection, teams, both share tables, requests, proposals, deletions and the auth schema; cannot call a player resolver; cannot create objects. Catalog shows no table privilege at all | E2.3, E2.7    |
| PUBLIC cannot invoke                          | A role with only schema usage was denied; catalog shows no PUBLIC execute on any admin function                                                                                                   | E2.2, E2.8    |
| Safe definer settings                         | All four: SECURITY DEFINER, `search_path=pg_catalog, pg_temp`, qualified names. A temp table named `administrators` with `search_path` pointed at it did not grant authority                      | E2.1, E2.13   |
| Arbitrary actor ids refused                   | No actor, a non-administrator account and an unknown id were all refused                                                                                                                          | E2.9 to E2.11 |
| Revocation on later transactions              | After the row revoke, the **same already-open** pooled and direct connections were refused on their next transaction                                                                              | E2.22         |
| Mutation and audit are atomic                 | When the audit insert failed a constraint, the sanction row was absent. A caller rollback after a successful call left neither                                                                    | E2.18, E2.19  |
| Exact replay                                  | Returned the identical stored outcome; still one audit row and one state row                                                                                                                      | E2.16         |
| Same command id, different content            | Refused with `command-conflict`; state unchanged                                                                                                                                                  | E2.17         |
| Administrator cannot be sanctioned            | Refused                                                                                                                                                                                           | E2.20         |

Findings the design did not anticipate:

1. **A transaction opened under REPEATABLE READ before the revoke kept its authority, including for a write.** After the function was changed to grant authority only under READ COMMITTED, that transaction was refused from its first statement, and an open READ COMMITTED transaction was refused on its next statement after the revoke. (E2.22, F3)
2. **An actor id set at session level was honoured by a later statement on the pooled connection.** The actor must only ever be set transaction-locally, as the player path already does. (E2.12)
3. **Password change does not end connections.** Pooled and direct connections opened before the change kept working. New connections with the old password failed. (E2.24, F2b, F2c)
4. **A forced cut-off exists.** The owner could set the role to no-login and terminate its four backends; afterwards both existing connections failed. Side effect: after login was re-enabled, the pooler went on refusing that role with a cached error for a period I did not measure. (E2.26, E2.27, follow-up run)
5. **Three existing functions are executable by PUBLIC** (`keep_source_fenced`, `legacy_account_guard`, `recovery_write_guard`). They run with the caller's rights, so they expose nothing; noted for tidiness. (E2.4)

### What the database enforces and what it does not

- **Enforced by the database:** which role may call what; that authority is a live `administrators` row checked in every call; bounded results; atomic audit; replay and conflict handling; no path to write `administrators`.
- **Depends on the application server:** that the actor id placed in the transaction is the freshly verified session's account. Anyone holding the admin connection string can set the administrator's id. The separate role does not protect against a compromised server holding both credentials; it limits that attacker to the admin function set, and emptying `administrators` by CLI removes even that without a redeploy.

### Authorization contract (final proposal)

1. `edenforge_admin`: login, no inheritance, no memberships, execute on named admin functions only.
2. Admin tables: forced RLS, nothing granted to any login role.
3. Every admin function: SECURITY DEFINER, fixed `search_path`, PUBLIC revoked, authority checked first.
4. Authority requires session user `edenforge_admin`, READ COMMITTED, and a non-revoked `administrators` row matching a transaction-local actor id.
5. Read functions are `STABLE` SQL naming explicit columns, with hard row caps.
6. Mutations: UUIDv7 command id, fingerprint, stored outcome, audit row in the same call, authority checked before the replay lookup.
7. `administrators` changes only by migration-owner CLI. Emergency order: revoke the row, then no-login plus terminate, then reset the password.

## 4. Final dispositions

| Finding                                           | Disposition                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F-ADMIN-01** recovery, HIGH                     | **Open pending evidence.** The architecture contract is in section 5, with reconciliation bound to the latest recorded administrative authority and no bypass by attestation. No recovery experiment was run or authorized. Acceptance needs a disposable restore rehearsal during the capability-5 increment. The limitation is stated: actions after the last independently preserved record cannot be reconstructed automatically. |
| **F-ADMIN-02** authorization, HIGH                | **Resolved at the database level by experiment,** with two additions to the contract (READ COMMITTED; transaction-local actor). Every listed guarantee was observed except the application-server part, which needs application tests in the first increment that ships the role. No claim is made about password rotation ending connections or session age proving credential entry.                                                |
| **F-ADMIN-03** suspension and ban, HIGH           | **Accepted directionally; contract unchanged** from spike section 6 (matrix, evasion paths, lock order). Addition from the experiment: sanction and restriction functions must also require READ COMMITTED. Exact SQL and race tests belong to the sanctions increment.                                                                                                                                                               |
| **F-ADMIN-04** destructive web operations, MEDIUM | **Closed.** No irreversible action and no migration-owner operation in the web interface; no step-up claimed.                                                                                                                                                                                                                                                                                                                         |

Latest dispositions after the owner's review of this document (2026-12-13), which stand where they differ from the table: **F-ADMIN-01 open** pending an actual recovery rehearsal. **F-ADMIN-02 accepted at the database layer**; application-server authorization still requires implementation and independent security review. **F-ADMIN-03 accepted directionally.** **F-ADMIN-04 closed.**

## 5. Capability 5 and recovery v5 — architecture contract

Not implemented and **not experimentally verified**: no restore, rollback or reconciliation has been run. Each line is a requirement for the increment that builds it.

| Topic                             | Contract                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RB compatibility before migration | A bridge build accepts capability 4 and 5, offers runtime capability 5, ships v5 tooling, and leaves administration inert at capability 4. It deploys and soaks before the migration, as the 3 to 4 sequence did.                                                                                                                         |
| After migration                   | The database CHECK pins capability 5. Rollback never goes below the bridge build.                                                                                                                                                                                                                                                         |
| Pre-administration runtimes       | Fail closed with 503 on every path, because the guarded control view and `strategy_enabled()` require the exact capability. To be proven by a rollback test in the style of the existing cloud-teams rollback test.                                                                                                                       |
| Old recovery tooling              | Refuses a capability-5 database before reading, and cannot parse a v5 artifact. v5 tooling refuses to restore a v5 artifact into a capability-4 target.                                                                                                                                                                                   |
| What the cut contains             | Sanctions, content restrictions, platform settings and the full audit log, each in the hard-coded list, the empty-target check and the purge lists, with strict row schemas. No new column on any existing backed-up table.                                                                                                               |
| What it does not contain          | `administrators`. A restore leaves it empty; the owner re-grants by CLI.                                                                                                                                                                                                                                                                  |
| Restore-held state                | Every v5 restore, latest or older, ends `restore-blocked` with an administrative-reconciliation flag that only a maintenance transaction can clear, modelled on the existing rotation flag and its constraint and trigger.                                                                                                                |
| Public resolver isolation         | In `restore-blocked` all three resolvers and all writes are already closed. The contract adds a test that asserts it for the reconciliation flag specifically. Traffic is pointed at a restored target only after the flag is cleared.                                                                                                    |
| Latest administrative authority   | Each audit row has a monotonic sequence. Custody records the highest sequence it has seen, at every checkpoint and every administrative export, under a new custody label. That mark is the authority.                                                                                                                                    |
| Reconciliation                    | Refuses unless the state being reconciled reaches custody's mark: either the cut already contains it, or a signed export at that sequence is supplied. It applies the last state per target and is idempotent.                                                                                                                            |
| Missing or stale record           | If custody's mark is ahead of the cut and no export at that mark is supplied, reconciliation refuses and the installation stays held. An operator statement does not substitute. The only exits are finding the export or an explicit, separately recorded decision by the owner to re-enter the missing actions by hand and then export. |
| Limitation                        | An action taken after the last export is unknown to custody and is lost with the database. Reconciliation cannot detect it. The admin interface must show how many actions are unexported, and the operating rule is to export after each moderation session.                                                                             |
| Audit and receipts                | The audit log is the command receipt and is restored in full, so a replayed command id still returns its stored outcome after restore. Player receipts stay restored empty.                                                                                                                                                               |
| Older cut                         | Existing link rotation and reconciliation are both required; either one alone leaves the installation held.                                                                                                                                                                                                                               |
| Account deletion                  | Purge removes the account's sanction and report rows and reduces its id to a digest in audit rows. The restore check "deleted account survived" covers the new tables. A catalog test fails if any table with an account column is missing from the purge lists.                                                                          |

Cost: one more bridge release sequence, a custody format revision and a restore rehearsal on a disposable branch.

## 6. An earlier read-only dashboard

**Feasible and safe at capability 4, independent of capability 5.** Reasons, from the code and the experiment:

- It needs one piece of state, `administrators`. If a restore drops it, the table is empty and every admin function refuses: it fails closed, and that is already the intended post-restore behaviour.
- No sanction, restriction or audit state exists, so there is nothing a restore or rollback could silently lose.
- An unknown table does not break backup or the empty-target check; only new columns on known tables do, and none are added.
- An older deployment simply has no `/admin` route; the database objects are inert.
- It is the same role, table, CLI bootstrap and route gate the full design needs, so nothing is thrown away. The capability-5 migration later adopts the table unchanged.

Scope ("S1"):

- `edenforge_admin` role, `administrators`, CLI grant and revoke, the route gate, and one or two `STABLE` read functions.
- Counts: registered users and new per day; accounts with a Cloud collection; teams and accounts with teams; links by type and status; requests by status; proposals by state; database size. Links out to the Neon and Vercel consoles.
- No lists of accounts, no content, no email, no mutations.

Conditions:

- The Production owner role's attributes must be confirmed first by one read-only catalog query the owner runs. In QA the owner bypasses row security and reads the auth schema; the functions depend on both.
- `db:verify` and the purge lists are updated for the new table.
- A second connection variable with the same strict validation as the runtime one.

Faster stopgap ("S0"): an operator CLI that prints the same counts as migration owner from the trusted machine. No schema, no web surface, consistent with existing operator commands. It can exist days before S1 and be retired when S1 ships.

## 7. Remaining owner decisions

All four below were decided by the owner on 2026-12-13; see section 13 for the decisions as given. The R9 wording here ("identified by the link the reporter supplied") is **superseded**: the command takes a share id or a report reference and never the link.

Exact text of the four requested:

- **R1.** "Adopt capability 5 with recovery v5 for administrative state: the state is part of the cut, every v5 restore stays held until reconciliation reaches the latest administrative sequence recorded in custody, and a signed export carries changes made after a cut." Recommendation: yes.
- **R4.** "A banned account is refused every authenticated Cloud operation, including reading its own data. Export and deletion for a banned account are handled through the support contact and the existing operator procedure." Recommendation: yes. Alternative: read-only access while banned.
- **R5.** "A community-suspended account may close, revoke, withdraw and delete its existing public content, but may not edit it, refresh it, replace its link, extend it or reopen it." Recommendation: yes. Alternative: allow edits.
- **R9.** "Add an operator-only command, run as migration owner from the trusted machine, that irreversibly revokes one Collection Sharing or Team Sharing link identified by the link the reporter supplied, with the same effect as the owner's own revocation." Recommendation: yes, now.

Others:

| #   | Decision                             | Recommendation                                                         |
| --- | ------------------------------------ | ---------------------------------------------------------------------- |
| R2  | Registration pause                   | Not in the MVP                                                         |
| R3  | Registered-user source               | **Resolved by experiment:** bounded owner function over the auth table |
| R6  | Popularity from private collections  | Allow with a minimum-count threshold                                   |
| R7  | Vercel Web Analytics                 | Defer; it needs a new dependency                                       |
| R8  | Audit retention                      | Indefinite, ids reduced to digests on deletion                         |
| R11 | Early statistics                     | S1, with S0 first if wanted this week                                  |
| R12 | Contact address for the policy pages | Owner to supply                                                        |

### R9 evaluation

- **Input (superseded):** ~~feature and the reported link, read from a prompt~~. Decided: feature plus a share id or a report reference (the SHA-256 of the token, which reporters obtain from the shared page in A0). No `--from-link` option initially. Plus the usual direct host and database confirmation.
- **Lookup:** by id or by stored digest. The command never receives a token; output is the link id and the outcome.
- **Locks:** fence shared, then the owner's account lock exclusive, then for team links the digest lock, matching purge and the request takedown.
- **Effect:** set `revoked_at` where it is null. Outcomes: revoked, already revoked, not found. Resolvers already return 404 for revoked links, and existing copies are untouched.
- **Recovery:** `revoked_at` lives in tables already inside the cut; take a checkpoint afterwards, as after a takedown.
- **To verify at implementation:** that an owner's later revoke command on a link the operator already revoked returns cleanly against the team-link receipt logic.
- **Limits:** irreversible, no audit table until administration exists (record it in the operations record), and it does not stop the same account publishing again.

## 8. Roadmap

| Order         | Increment                                                     | Depends on             |
| ------------- | ------------------------------------------------------------- | ---------------------- |
| Now           | **A0** policy pages and contact channel                       | R12                    |
| Now           | **R9** link revocation command                                | R9                     |
| Now, optional | **S0** statistics command                                     | R11                    |
| Next          | **S1** read-only dashboard at capability 4                    | Production owner check |
| Then          | **A1** capability 5, recovery v5, audit, held restore         | R1                     |
| Then          | **A2** read-only users and public content listings            | A1                     |
| Then          | **A3** sanctions and restrictions                             | R4, R5                 |
| Then          | **A4** publication controls; **A5** reports; **A6** analytics | A3                     |

The beta is supported by A0, R9 and existing procedures. Broader growth should wait for A3 and A5.

## 9. A0 handoff

Immediate improvements to a live beta, not launch gates.

> **Superseded by Draft PR #47**, which is the current A0 content. Four lines below are not accurate as written and must not be reused: "necessary cookies only" and "no analytics" are narrowed there to what EdenForge itself sets and adds; "hosting logs are short-lived" is replaced by a statement that Vercel, Neon and Google keep their own operational records under their own retention; "deleted data leaves backups within that period" is replaced by a working practice of about 30 days with no guarantee; and "asking the reporter for the link" is replaced by the report reference, with a private email for reports and the public issue tracker for bugs and suggestions only.

**Privacy notice** (`/privacy`). Facts it must state, each taken from the code:

- Guest use keeps the collection and teams in the browser only.
- Signing in uses Google through Neon Auth, which holds the account id, name and email. EdenForge's own tables hold the account id with the collection, teams, links, requests and proposals.
- A public link stores a snapshot chosen at publication and shows it to anyone with the link, until it is revoked or expires. Link pages are marked no-index.
- Sign-in uses necessary cookies only. There is no analytics or advertising.
- Rate limiting uses the IP address in memory; hosting logs are short-lived.
- YouTube is contacted only when a viewer presses play.
- Encrypted backups are kept 30 days, so deleted data leaves backups within that period.
- How to request deletion or a copy, and the contact address.

**Community guidelines** (`/guidelines`): what may go in team names and notes, request text, proposals and video links; no harassment, sexual or violent content, spam, illegal or infringing material, or personal information; consequences (link revocation, request takedown, account removal).

**Contact and abuse reporting:** one address or form, linked from the footer of every page and from `/s`, `/t` and `/r`, asking the reporter for the link. It replaces the current route of opening a GitHub issue to ask for a private contact.

**Emergency procedures** (operator note, linking the existing runbooks): firewall write pause; request takedown; account purge; rollback; feature flags; checkpoint; the daily check; and the R9 command once it exists.

**Build notes:** two static pages with existing typography and components, footer links, no new dependency, no database. Check signed-out access, 390 px width and keyboard use. Confirm the Google consent screen points at the privacy page.

## 10. Design handoff readiness

| Area                                                | State                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| A0 pages and footer                                 | **Ready now**                                                            |
| Admin shell, restricted-access state, Overview      | **Ready now** (S1 scope)                                                 |
| Users, Public content and links                     | Ready after R1; read-only layouts are settled                            |
| Sanction and restriction flows, player-side notices | Blocked on R4 and R5                                                     |
| Reports                                             | Settled: signed-in, one per item, five reasons                           |
| Controls                                            | Settled: publication pauses per feature; no registration pause           |
| Audit                                               | Settled: includes refused attempts and an "unexported actions" indicator |

Navigation stays at six sections: Overview, Users, Public content and links, Reports, Controls, Audit. Resolved: single administrator, no impersonation, no private data, no irreversible actions, reversible restrictions, registered count from the provider table. ~~Unresolved: R1, R4, R5, R6, R7.~~ **Superseded:** R1, R4 and R5 are decided (section 13). Still open: R6, R7, R8.

## 11. Cleanup and cost

- Deleted: the disposable branch with its compute, Neon Auth instance, roles and data. Identity was checked against the creation record before deletion.
- Verified afterwards: the project lists one branch (`main`), including when deleted branches are requested; `main` still has only the `public` schema, the original roles and no Neon Auth.
- `main` was only read (catalog queries); its size is unchanged.
- Local: the file holding the disposable owner credential and all scratch output were deleted. The credential belonged to the deleted branch. It appeared once in this session's tool output.
- The Production-scoped database connection available in this session was not used.
- Cost: no charge. The branch existed for about ten minutes on 0.25 CU; the project's usage counters had not yet updated when checked.

## 12. Evidence status: what was observed and what is only proposed

Every statement in this series falls into one of four classes. Nothing in the fourth class has been tested anywhere.

| Class                                                                          | What it covers                                                                                                                                                                                                                                                                                                                                                                                                                               | Where                                                                                       |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Observed by experiment** on one disposable QA branch with synthetic accounts | Neon Auth table readability and privileges; column-limited grants; the bounded-function route; every row of the execute-only role table; replay, conflict and atomicity; revocation on already-open pooled and direct connections; REPEATABLE READ keeping authority and READ COMMITTED not; a session-level actor being honoured on a pooled connection; password change not ending connections; no-login plus terminate ending them        | Sections 2 and 3; raw output in `docs/measurements/admin-spike/`                            |
| **Read in source** at `872cf0414ebfd60cbd0f856c55d9bfc914ee8522`               | Current roles, RLS, lock numbers and order, resolvers, restore end states, capability checks, custody, token digests                                                                                                                                                                                                                                                                                                                         | Discovery section 1, spike sections 5 and 6, R9 contract. Citations rechecked on 2026-12-13 |
| **Read in provider documentation or client packages**                          | Neon Auth webhooks, session fields, management API, Vercel Web Analytics limits                                                                                                                                                                                                                                                                                                                                                              | Spike sections 3 and 7                                                                      |
| **Architectural proposal, not tested**                                         | Capability 5 and recovery v5 in full (section 5 and the recovery proposal); the held restore and reconciliation; the audit sequence and custody mark; the sanction and restriction matrix and its SQL enforcement; the mechanism that _enforces_ a transaction-local actor and the advisory "admin authority" lock (A1-R plan section 3); the application-server identity boundary; the R9 command; the A1-R dashboard and its catalog query | As listed                                                                                   |

**Recovery was not experimentally verified.** No restore, rollback, reconciliation or capability-5 migration has been run on any database. Everything said about them is design. F-ADMIN-01 stays open for that reason.

Two later review conditions qualify sections 5 and 6 of this document. **F48-01:** the claim in section 6 that the read-only dashboard is "feasible and safe at capability 4" holds only if the compatibility and authority conditions in the A1-R plan, section 12, are demonstrated; an unchanged capability number is not evidence. **F48-02:** section 5 must be read with the three states defined in the recovery proposal, section 6; the held restore does not prevent the loss of an action committed after the last independent export.

The experiment used the QA branch's owner role. Whether Production's owner role has the same attributes is unknown until the catalog query in the A1-R plan (section 8) is authorized and run.

## 13. Owner decisions and accepted contract additions (2026-12-13)

Recorded from the owner's acceptance of the two experiments. These replace the "recommendation" wording in section 7.

| Item                    | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Experiments             | Both accepted on the reported evidence. Not to be repeated without new evidence                                                                                                                                                                                                                                                                                                                                                                            |
| R1                      | Capability 5 and recovery v5 are the preferred architecture, **conditional on recovery evidence**                                                                                                                                                                                                                                                                                                                                                          |
| R4                      | A ban blocks ordinary authenticated Cloud use, including private Cloud reads. A safe, identity-verified support, personal-data access and deletion procedure is preserved                                                                                                                                                                                                                                                                                  |
| R5                      | A community-suspended account keeps ordinary private functionality and may close, revoke, withdraw and delete its own public content. It may not publish, contribute, report, edit public content, refresh, replace, extend or reopen restricted publication paths                                                                                                                                                                                         |
| R9                      | Approved as a narrow operator-only command, a separate increment. Target by share id or report reference; no `--from-link` initially; expired links may be revoked while the record exists; already revoked is idempotent; a missing record gets an honest outcome; raw tokens are never exposed; private copies, lock order and recovery contracts are preserved; revocations made after a selected older cut are reconciled before public access resumes |
| R12                     | The owner will supply a dedicated support address. None is invented or published as a placeholder                                                                                                                                                                                                                                                                                                                                                          |
| Outside the initial MVP | Registration pausing; destructive web administration                                                                                                                                                                                                                                                                                                                                                                                                       |

Accepted additions to the authorization contract in section 3:

1. **READ COMMITTED** is required for administrative authority checks and for sanction mutations.
2. The administrator **actor identity is transaction-local**. No reliance on session-level actor settings.
3. Authority is **checked afresh inside every privileged transaction**.
4. **No assumption that password rotation terminates established connections.**
5. **Database authorization and application-server identity verification are separate security boundaries.** The first was observed; the second is not built.
6. The concurrency contract for a revocation racing a running administrative mutation must be defined **without overstating it**: revocation takes effect on the next transaction (and, under READ COMMITTED, the next statement); it does not abort a transaction that was already authorized and is executing. A proposal is in the A1-R plan, section 3.

Items 1 and 2 were observed as necessary (findings 1 and 2 in section 3). How item 2 is _enforced_ by the database is a proposal.

## Appendix A. Original independent review findings (verbatim)

Reproduced from the review that authorized the experiments. The status line under each is the reviewer's at that time; the latest disposition is in section 4.

### F-ADMIN-01 — Administrative recovery — HIGH

> The original discovery proposed a signed independent administrative artifact.
> The concern was that a crash after a successful administrative action but before artifact export could lose a confirmed sanction or restriction.
> A signature proves authenticity, not freshness or completeness.
> The design must also prevent rollback to an older deployment from bypassing administrative enforcement.
> The new capability-5 recommendation addresses part of this concern and is provisionally preferred.
> Required invariant:
> No restored or rolled-back installation may silently expose restricted content or allow sanctioned publication because administrative state is missing, stale or unsupported.
> Recovery must remain held until reconciliation is explicitly completed.
> An explicit nothing-to-reapply decision must not substitute for establishing the latest available administrative authority.
> Document the unavoidable limitation that actions after the last independently preserved record cannot be reconstructed automatically.
> Status: PARTIALLY RESOLVED by design. Compatibility and recovery evidence remain necessary before implementation acceptance.

### F-ADMIN-02 — Administrative authorization — HIGH

> The dedicated edenforge_admin role and CLI-managed administrators table were provisionally accepted.
> Required guarantees:
>
> - No administrative privileges through the player runtime role.
> - Stable actor identity from a freshly verified server-side session.
> - No client-controlled administrator identity.
> - Revocation effective on subsequent transactions, including previously opened pooled connections.
> - No arbitrary SQL or private player table access.
> - Exact command identity, request fingerprint and stored outcome.
> - Administrative mutation and audit record committed atomically.
> - No claim that password rotation immediately terminates existing connections.
> - No claim that session age proves recent credential entry.
>
> Status: PENDING the execute-only role experiment.

### F-ADMIN-03 — Suspension and ban enforcement — HIGH

> Community suspension and account ban are separate product concepts.
> Community suspension blocks publication, contributions and reporting while preserving private use and safe withdrawal, revocation and deletion paths.
> Account ban blocks ordinary authenticated use while preserving appropriate data deletion and support paths.
> Enforcement must cover existing sessions, SQL command functions, public resolution, link replacement, reopen, edit, refresh, extend, imports, concurrent operations and receipt replay.
> A content restriction must remain authoritative even when the owner attempts to change the underlying publication.
> Previously legitimate private copies remain independent.
> Status: ACCEPTED directionally. Exact enforcement and concurrency contracts remain required before implementation.

### F-ADMIN-04 — Destructive web operations — MEDIUM

> Do not expose irreversible request deletion or migration-owner maintenance operations through the initial administrative web interface.
> Prefer reversible restrictions, sanctions and audited controls.
> Existing destructive operator CLI procedures remain separate.
> Do not invent a step-up guarantee that Managed Auth cannot provide.
> Status: ACCEPTED.
