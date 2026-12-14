# EdenForge v2.2 — A1-R: early read-only administration dashboard (plan and design handoff)

Status: 2026-12-14: design **C+** selected and the database increment implemented (section 14, which applies where it differs); owner decisions recorded (sections 11 and 13); reconciled with `main` and the CI method in **section 13**, which applies where it differs. Earlier: 2026-12-13 (handoff finalized; query hardened and its fields explained; compatibility and authority conditions from review finding F48-01 added as section 12). Plan only. Nothing implemented, no database touched, the query in section 8 has not been executed anywhere. Builds on `platform-administration-experiments.md` (sections 3 and 6, there called "S1"). Source read at `origin/main` `872cf04`.

## 1. Scope

A signed-in owner opens `/admin` and sees aggregate counts. That is all.

- Capability stays 4 and recovery stays v4, **provided the compatibility conditions in section 12 are demonstrated**. An unchanged capability number is not evidence of compatibility.
- To be shown, not assumed: the player runtime role `edenforge_runtime`, its grants and every existing function stay exactly as they are.
- No mutation endpoint, no sanction, no link or content restriction, no account list, no content, no email or name, no unrestricted SQL, no analytics infrastructure, no per-user activity tracking.

## 2. Security boundaries

Two separate boundaries. Neither substitutes for the other.

| Boundary                    | What it establishes                                                                                                                                              | Evidence                                                                                                  |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Database authorization      | Only role `edenforge_admin` can execute the admin functions; authority is a live `administrators` row checked inside every call; results are bounded aggregates. | Observed in the accepted experiment (E2.1 to E2.13, E2.22, F3).                                           |
| Application-server identity | The actor id placed in the transaction is the account of a session freshly verified with the provider on this request.                                           | **Not yet built or tested.** Needs implementation and independent security review (F-ADMIN-02 remainder). |

Anyone holding the admin connection string can claim the administrator's id. The role limits that holder to the admin function set, which in A1-R is read-only counts.

## 3. Database objects (one additive migration at capability 4)

| Object                                | Definition                                                                                                                                                                                                                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role `edenforge_admin`                | `LOGIN NOINHERIT`, no memberships, no table privileges anywhere. `USAGE` on schema `edenforge`; `EXECUTE` on `admin_overview()` only. Password set by the owner out of band, never in the migration.                                                                                           |
| Table `edenforge.administrators`      | `account_id text`, `granted_at`, `revoked_at`; one live row per account. RLS enabled and forced, no policy, `REVOKE ALL` from PUBLIC, `edenforge_runtime` and `edenforge_admin`. `recovery_write_guard` trigger like every other table.                                                        |
| Function `edenforge.admin_actor()`    | Private (no grant to any login role). Returns the actor or raises `admin-unavailable`. Requires all of: `session_user = 'edenforge_admin'`; `transaction_isolation = 'read committed'`; a transaction-local actor (below); a row in `administrators` for that actor with `revoked_at IS NULL`. |
| Function `edenforge.admin_overview()` | `STABLE SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, fully qualified names, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO edenforge_admin`. Calls `admin_actor()` first, then returns one `jsonb` document of counts (section 6). No arguments.                                       |

Accepted contract additions, applied:

- **READ COMMITTED** is required by `admin_actor()`. Under REPEATABLE READ a transaction opened before a revoke kept its authority (E2.22); with the requirement it was refused from its first statement (F3).
- **Transaction-local actor, enforced rather than assumed.** A session-level setting was honoured on a pooled connection (E2.12). Proposed mechanism, _to be proven at implementation, not observed in the experiment_: the server sets `set_config('edenforge.admin_actor', <account id> || ':' || pg_current_xact_id()::text, true)` and `admin_actor()` refuses unless the suffix equals the current transaction id. A value left at session level by anything else carries another transaction's id and is refused. The setting name is distinct from the player path's `edenforge.user_id`.
- **Fresh authority in every privileged transaction.** `admin_actor()` runs inside every function call; nothing caches authority in the connection, the pool or the process.
- **No assumption that password rotation ends connections.** It does not (E2.24, F2c). The emergency order is: revoke the row; then `NOLOGIN` plus terminate the role's backends; then reset the password. The pooler may keep refusing the role for an unmeasured period after login is re-enabled (experiments, finding 4).

### Concurrency: revocation racing an administrative call

Stated without overstating:

- A revoke takes effect at the next statement of any READ COMMITTED transaction and at the first statement of any later transaction, on pooled and direct connections already open (E2.22, F3).
- **It does not abort a statement that has already passed the authority check and is executing.** In A1-R that statement is a read-only aggregate, which returns once.
- For the later mutation increments this must be a designed property, not an accident. Proposed contract: every admin function takes a shared advisory lock on one "admin authority" key for its transaction; the CLI revoke takes the same key exclusive before updating the row. Then a revoke waits for transactions already authorized to finish, and returns only when none is running; every transaction that starts afterwards is refused. A mutation authorized before the revoke still commits. That is the stated limit, and the audit row (capability 5) is how it is seen afterwards. Not needed for A1-R; listed so A1-R's function shape does not preclude it.

## 4. Administrator bootstrap (CLI only)

`pnpm db:admin <grant|revoke|list> [account-id] <direct-host> <database>`, migration owner, trusted machine, the same host-and-database confirmation as `purge-account`.

- No web path creates, promotes or removes an administrator. `edenforge_admin` cannot read or write `administrators` (E2.7).
- `grant` refuses an account whose digest is in the deletion tombstones. `revoke` sets `revoked_at`. `list` prints account ids and times only.
- Grants do not expire automatically. No administrative permission is ever granted automatically (owner decisions, 2026-12-14).
- The account id is the Neon Auth user id the owner reads from their own signed-in session (`/api/auth/session`). Email is never an authorization input.
- Account purge must delete the account's `administrators` row; a catalog test fails if a table with an account column is missing from the purge lists.

## 5. Application

| Piece              | Plan                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connection         | New variable `EDENFORGE_ADMIN_DATABASE_URL`: pooled host, `sslmode=require`, `.neon.tech`, user exactly `edenforge_admin`. `openDatabase` gets the same strict validation it applies to the runtime user (`connection.ts:26-31`) and refuses the runtime variable carrying the admin user and the reverse.                                                                                                                 |
| Server-only module | `src/server/admin/overview.ts` with `import "server-only"`. One function: verify, open, `BEGIN` (default READ COMMITTED), set the transaction-local actor, `select edenforge.admin_overview()`, commit, close. Strict zod parse of the result.                                                                                                                                                                             |
| Identity           | `verifiedAccount()` (`src/server/auth.ts:46`): provider check with the cookie cache disabled, on every request. No admin flag in a cookie, token, header or client state.                                                                                                                                                                                                                                                  |
| Route              | `src/app/admin/layout.tsx` and `page.tsx`: a separate route and layout outside the `(codex)` group, not a tab in the player navigation, no `AppShell`. Server-rendered on each request (`dynamic = "force-dynamic"`), `Cache-Control: private, no-store`, `robots: noindex`.                                                                                                                                               |
| Gate               | The standard 404 of an unknown route for: feature variable or admin URL absent; **not signed in**; signed in and the database answers `admin-unavailable`; and any failure before the database has accepted the actor (provider or database unreachable), which is logged on the server. The error state, saying nothing changed, appears only after the actor was accepted, for example when the result fails the schema. |
| Surface            | One GET document. No API route, no server action, no form. Refresh is a page reload, so there is no state-changing request to forge.                                                                                                                                                                                                                                                                                       |
| Rollback           | An older deployment has no `/admin` route; the database objects are inert.                                                                                                                                                                                                                                                                                                                                                 |

## 6. Initial metrics

The first dashboard is for a beta that is already live, so it shows, in this order: registered users; new registrations today; registration history for 7 and 30 days; Cloud collection adoption; Cloud teams; published links; Strategy Requests by status; proposals. All come from rows that already exist. Nothing here needs new instrumentation or tracking.

Every tile shows its definition, source and the time the query ran. Counts are whole-table aggregates; none is per account.

| Metric                           | Definition                                                                            | Source                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Registered users                 | Rows in the provider's user table. Accounts created by any route, minus deleted ones. | `count(*)` over `neon_auth."user"`, inside `admin_overview()` only |
| New registrations today          | `createdAt` on the current UTC day                                                    | same                                                               |
| Registrations, 7 and 30 days     | Count per UTC day for the last 30 days (at most 30 buckets), summed for 7 and 30      | same; names only `id` and `createdAt`                              |
| Accounts using Cloud collections | Accounts with a collection revision row                                               | `collection_revisions`                                             |
| Saved Cloud teams                | Rows; and accounts with at least one                                                  | `teams`                                                            |
| Collection Sharing links         | Active, revoked, expired                                                              | `collection_shares`                                                |
| Team Sharing links               | Active, revoked, expired                                                              | `team_shares`                                                      |
| Strategy Requests                | By status (open, closed, expired)                                                     | `strategy_requests`                                                |
| Proposals                        | Total and by state                                                                    | `strategy_proposals`                                               |
| Active public links              | Active collection links + active team links + open requests                           | derived from the three above                                       |
| Database size                    | `pg_database_size(current_database())`                                                | catalog function                                                   |
| Provider quotas                  | Not available to the application                                                      | Links to the Neon and Vercel consoles                              |

Rules:

- "Registered users" is never labelled "active users". There is no activity data.
- No historical traffic, DAU, WAU or retention is shown or implied. Before a registration existed there is no bucket, not a zero invented for it.
- Registration counts come only from the bounded function over the provider table (experiments, R3). `admin_overview()` never selects email, name, session, account, verification or key columns, and never writes to `neon_auth`.
- An aggregate that cannot be computed returns `null` with a reason and the tile shows "Unavailable", never 0.

## 7. Recovery and restoration

A1-R adds one piece of state, `administrators`, and it is deliberately **outside** the v4 cut.

| Situation                                                                     | What happens                                                                                                                                                                                                                                                     | Classification                                                   |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| v4 restore into a fresh migrated target                                       | The table is not in the backup, so the target's own table stays as it was: empty. A target that holds any record, live or revoked, is refused (F65-01). Every admin call raises `admin-unavailable`; `/admin` is a 404 for everyone.                             | **Absence of administrative permissions.** Safe and expected.    |
| Regaining access after that                                                   | The owner runs `db:admin grant` by hand after accepting the restored installation. **Nothing regrants automatically**: no migration, seed, restore step, environment variable or first-sign-in rule creates an administrator.                                    | Explicit owner act                                               |
| Provider-level restore (Neon history or a branch restored to a point in time) | The whole database returns as it was, **including `administrators` rows as of that moment**. An administrator revoked after that moment is live again.                                                                                                           | **Restoration of outdated authority.** Not safe by construction. |
| Mitigation for the second case                                                | Runbook step before any restored branch receives traffic: `db:admin list`, compare with the operations record, revoke anything not currently intended, and rotate the `edenforge_admin` password for that branch. In A1-R the exposure is aggregate counts only. | Procedural; stated as such                                       |

These two cases must not be conflated in the runbook or the UI: "administration unavailable" after a v4 restore is the system working; an administrator who reappears after a provider restore is a fault to correct before exposure.

Compatibility with existing tooling, to assert in tests rather than assume:

- Backup strict row schemas reject unknown **columns** on known tables; A1-R adds none.
- The empty-target check and backup lists are hard-coded and do not see the new table. As first built, the empty-target check therefore accepted a target that already held administrators; corrected under F65-01 (section 14.4).
- `db:verify` is extended: the new role's attributes and grants, PUBLIC execute absent, forced RLS on `administrators`, runtime grants byte-identical to before.
- Capability-5 work later adopts `administrators` unchanged and keeps it out of the cut (experiments, section 5).

## 8. Production catalog prerequisite — query and observed result

**Executed once, with the owner's approval, on 2026-12-13.** The result is at the end of this section. Before that, its syntax was checked on the empty `main` branch of the QA project, also in a read-only transaction.

It reads only system catalogs (`pg_roles`, `pg_auth_members`, `pg_namespace`, `pg_class`, `pg_attribute`) and privilege-inquiry functions. It reads no row of any `edenforge` or `neon_auth` table, no account record, credential, session or player content, and not `pg_authid`.

```sql
select
  current_user                                                       as role_name,
  session_user = current_user                                        as same_login,
  r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb,
  r.rolinherit, r.rolcanlogin, r.rolreplication,
  (select coalesce(array_agg(g.rolname order by g.rolname), '{}')
     from pg_auth_members m
     join pg_roles g on g.oid = m.roleid
    where m.member = r.oid)                                          as member_of,
  (select pg_get_userbyid(n.nspowner) from pg_namespace n
    where n.nspname = 'edenforge')                                   as edenforge_schema_owner,
  (select count(*) from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'edenforge' and c.relkind = 'r'
      and c.relowner <> r.oid)                                       as edenforge_tables_not_owned,
  (select pg_get_userbyid(n.nspowner) from pg_namespace n
    where n.nspname = 'neon_auth')                                   as auth_schema_owner,
  has_schema_privilege(current_user,
    (select n.oid from pg_namespace n where n.nspname = 'neon_auth'),
    'USAGE')                                                         as auth_schema_usage,
  has_table_privilege(current_user,
    to_regclass('neon_auth."user"'), 'SELECT')                       as auth_user_select,
  has_column_privilege(current_user,
    to_regclass('neon_auth."user"'), 'id', 'SELECT')                 as auth_user_id_select,
  has_column_privilege(current_user,
    to_regclass('neon_auth."user"'), 'createdAt', 'SELECT')          as auth_user_created_select,
  (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
    where a.attrelid = to_regclass('neon_auth."user"')
      and a.attname = 'id' and not a.attisdropped)                   as auth_user_id_type,
  exists (select 1 from pg_roles where rolname = 'edenforge_admin')  as admin_role_exists,
  current_setting('server_version')                                  as server_version
from pg_roles r
where r.rolname = current_user;
```

Every field, and why it is asked:

| Field                                             | What it reads                                         | Why the plan needs it                                                                                                                    |
| ------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `role_name`                                       | The role the query runs as                            | Confirms it ran as the migration owner, not the runtime role                                                                             |
| `same_login`                                      | Whether the login role equals the current role        | The existing operator commands refuse `SET ROLE`; the admin functions will be owned by this role                                         |
| `rolsuper`                                        | Superuser flag                                        | Expected false on Neon. If true, definer functions would carry far more power than the plan assumes                                      |
| `rolbypassrls`                                    | Whether the role bypasses row security                | **The deciding field.** The count functions run as this role over tables with forced RLS; without bypass they would silently return zero |
| `rolcreaterole`                                   | Whether it can create roles                           | Needed to create `edenforge_admin` in the migration                                                                                      |
| `rolcreatedb`, `rolreplication`                   | Database-creation and replication flags               | Recorded so the definer's power is fully known; no part of the plan uses them                                                            |
| `rolinherit`, `rolcanlogin`                       | Inheritance and login flags                           | Shows whether privileges could arrive through group roles                                                                                |
| `member_of`                                       | Names of roles this role belongs to                   | Any membership (for example a provider group role) changes what a definer function can reach                                             |
| `edenforge_schema_owner`                          | Owner name of schema `edenforge`                      | The role must own the schema to add the table and functions                                                                              |
| `edenforge_tables_not_owned`                      | A count of `edenforge` tables owned by someone else   | Expected 0. Ownership governs grants and who may attach triggers and policies                                                            |
| `auth_schema_owner`                               | Owner name of schema `neon_auth`                      | In QA this was a provider-managed role, not the database owner; confirms the same arrangement                                            |
| `auth_schema_usage`                               | Whether the role may use schema `neon_auth`           | Required for the registered-user count                                                                                                   |
| `auth_user_select`                                | Whether it may select from the provider's user table  | Same                                                                                                                                     |
| `auth_user_id_select`, `auth_user_created_select` | Column privileges on `id` and `createdAt`             | The only two columns the count function will name                                                                                        |
| `auth_user_id_type`                               | Data type name of `id`                                | `uuid` in QA; EdenForge stores account ids as text, so the function needs a cast                                                         |
| `admin_role_exists`                               | Whether a role named `edenforge_admin` already exists | The migration must not collide with or silently adopt an existing role                                                                   |
| `server_version`                                  | PostgreSQL version                                    | `pg_current_xact_id()` and the privilege functions used later depend on it                                                               |

It returns one row of booleans, role names, one count and one type name. If the `neon_auth` schema or its user table is absent, the corresponding fields are null rather than an error, except the two column checks, which raise if the table exists without those columns; that error is itself the answer.

Expected for A1-R to proceed as planned (the QA values, experiment S0 and E1.2): `rolsuper` false, `rolbypassrls` true, `rolcreaterole` true, `edenforge_tables_not_owned` 0, the four `auth_*` privilege columns true, `auth_user_id_type` `uuid`, `admin_role_exists` false.

### Observed result (Production, 2026-12-13)

How it was run: through the Neon connector, as the database owner role on the Production branch's read-write compute and database named in `docs/release-2.0-runbook.md`, inside one transaction whose first statement was `SET TRANSACTION READ ONLY`; the transaction reported `transaction_read_only = on`. Nothing was written. No table of `edenforge` or `neon_auth` was read. The connector does not show whether it reached the compute through its direct or its pooled host.

| Field                                             | Production                                                 | QA (experiment)                                                                                   |
| ------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `same_login`                                      | true                                                       | true                                                                                              |
| `rolsuper`                                        | false                                                      | false                                                                                             |
| `rolbypassrls`                                    | **true**                                                   | true                                                                                              |
| `rolcreaterole`                                   | true                                                       | true                                                                                              |
| `rolcreatedb`, `rolreplication`                   | true, true                                                 | true, true                                                                                        |
| `rolinherit`, `rolcanlogin`                       | true, true                                                 | true, true                                                                                        |
| `member_of`                                       | the provider's superuser group **and `edenforge_runtime`** | the provider's superuser group (checked on the empty `main` branch, where no runtime role exists) |
| `edenforge_schema_owner`                          | the owner role                                             | —                                                                                                 |
| `edenforge_tables_not_owned`                      | 0                                                          | —                                                                                                 |
| `auth_schema_owner`                               | `neon_auth` (provider-managed)                             | same                                                                                              |
| `auth_schema_usage`, `auth_user_select`           | true, true                                                 | true, true                                                                                        |
| `auth_user_id_select`, `auth_user_created_select` | true, true                                                 | true, true                                                                                        |
| `auth_user_id_type`                               | `uuid`                                                     | `uuid`                                                                                            |
| `admin_role_exists`                               | false                                                      | false                                                                                             |
| `server_version`                                  | 17.12                                                      | 17.12                                                                                             |

What this establishes: the Production owner role has the attributes the plan depends on, the same as in the experiment. What it does not establish: anything about behaviour. No function was created or called on Production.

One thing to carry into the design: **the owner role is a member of `edenforge_runtime`.** PostgreSQL 16 and later make the creating role a member of each role it creates, with the admin option. The same will happen for `edenforge_admin`. This does not give either login role anything, since membership runs from owner to created role and not the reverse, and `db:verify` already asserts the runtime role has no memberships. But two consequences need a test rather than an assumption: `admin_actor()` must compare `session_user`, never role membership, because the owner would pass a membership test; and the catalog assertions for the new role must expect the owner as a member and nobody else.

If `rolbypassrls` is false, owner-owned SECURITY DEFINER aggregates over forced-RLS player tables would silently count zero rows; the plan then changes (explicit aggregate policies for the definer, or counts from the owner CLI only) and returns for review before any migration.

## 9. Tests and review boundary

- Catalog: role attributes, grants, PUBLIC execute absent, definer settings, forced RLS, runtime grants unchanged.
- Database, disposable only: runtime denied; admin role denied on every table and every non-admin function; no actor, non-admin actor, session-level actor, stale-transaction actor, REPEATABLE READ all refused; revoke on an open pooled connection refused at next statement; empty `administrators` refuses everything.
- Application: wrong account, expired session, provider unavailable, missing variable, admin URL with the wrong user, result that fails the schema. Response body contains no id, digest, email or token.
- Recovery: backup and restore on a disposable database with the migration applied; assert the table is empty afterwards and `/admin` is 404; assert no step regrants.
- Review: independent security review of role, functions, gate and the identity boundary before the migration reaches Production.

No temporary CLI statistics dashboard is built (owner decision, 2026-12-14). The experiments document's "S0" stopgap is dropped.

## 10. Claude Design handoff — A1-R

The prompt to paste into Claude Design, asking for three visual directions, is `platform-administration-a1r-design-prompt.md`. This section is the specification it was derived from. Final for independent review. Standalone: it can be sent without the rest of this document. Synthetic data only. Do not implement.

**Hard rules.** No real numbers, names, emails or account ids. No metric that implies activity (active users, sessions, visits, retention, traffic). No control that changes anything.

**Product.** A private, read-only overview for the single owner of EdenForge, a fan-made Another Eden companion. It shows a handful of aggregate counts. It is not a moderation tool and has no actions.

**Identity.** EdenForge Design System 2.0, "The Traveller's Codex": parchment (light) and night-navy (dark) surfaces, gold as hairline and ornament only, teal for positive state. Marcellus for headings and large figures (one weight, never bold or italic), Source Sans 3 for everything else. Use only the existing semantic tokens (`src/styles/edenforge.tokens.json`, `docs/design-system.md`): surfaces `canvas`, `sunken`, `surface`, `raised`; text `text`, `text-2`, `text-3`; lines `border`; accent `gold-ink`; type steps `eyebrow`, `h1`, `h2`, `body`, `small`. No new colour, radius, shadow or font. Existing components (`Button`, `InlineNotice`, `Badge`, `SegmentedControl`, `ProgressBar`, native `dialog`). Quieter than the player app: no elemental stages, no artwork, no particles.

**Screens and states to design**

1. _Admin navigation._ A separate shell from the player app: "Administration" context label, the signed-in account's display name, one destination ("Overview") with room for five later ones shown as not yet available, theme control, "Back to EdenForge". Sidebar from 1024 px; compact top bar below.
2. _Dashboard overview._ Groups: Accounts (registered, new today, 7 days, 30 days, using Cloud collections), Content (Cloud teams, accounts with teams), Public links (collection, team: active, revoked, expired; active public links total), Strategy Requests (open, closed, expired; proposals), Infrastructure (database size; links out to the Neon and Vercel consoles).
3. _Registration chart._ New registrations per UTC day, last 30 days, with a 7-day and 30-day toggle. One series. Days before the first registration are absent, not zero. Accessible table alternative. No "active users", no traffic, no trend claims.
4. _Metric definitions._ Each tile exposes its definition and source in plain words (inline or a disclosure), e.g. "Registered users: accounts that exist with the sign-in provider. Not a measure of activity."
5. _Freshness._ "As of 14:02 UTC" on the page and a Refresh control that reloads. No live updating.
6. _Unavailable data._ A tile whose value could not be computed shows "Unavailable" with a reason, visually distinct from 0.
7. _Empty._ A new installation: zeros and an empty chart with a sentence, not an illustration.
8. _Loading._ Skeleton tiles, no spinners over content, reduced-motion safe.
9. _Error._ The overview could not be loaded; nothing was changed; Retry.
10. _Unauthorized._ Signed out, or signed in without administrator authority: the same standard not-found page as any unknown address (design that page if none exists). No sign-in prompt.
11. _Administration unavailable._ Shown to no one in the browser (it is a 404), but include a short operator-facing note in the spec: after a restore the administrators list is empty until the owner regrants from the command line.

**Layouts.** 390 px, 768 px, 1280 px and 1600 px; light and dark for each. Tiles reflow from one column to a grid; the chart keeps a readable minimum height; nothing scrolls horizontally at 390 px.

**Accessibility.** Keyboard reachable in reading order, visible focus, no colour-only meaning, numbers in tabular figures, status announced on refresh, reduced motion respected.

**Synthetic data for the mock.** Registered 1,284; today 17; 7 days 212; 30 days 1,031; Cloud collections 866; Cloud teams 2,140 across 512 accounts; collection links 301 active, 44 revoked, 97 expired; team links 188 active, 21 revoked, 36 expired; requests 64 open, 119 closed, 208 expired; proposals 733; database 41 MB. One variant with "Registrations: Unavailable".

**Out of scope for this handoff.** Users, content, links, reports, controls, audit, sanctions, any button that changes anything.

## 11. Open decisions

1. Done: the section 8 query was approved and run; result in section 8.
2. Decided 2026-12-14: signed-out visitors to `/admin` receive the standard 404.
3. Decided 2026-12-14: authenticated non-administrators receive the same 404.
4. Decided 2026-12-14: no temporary CLI statistics dashboard.
5. Decided 2026-12-14: no automatic expiry of administrator grants. Stale authority after a provider-level restore is handled by the runbook step in section 7.
6. Decided 2026-12-14: grant and revoke stay trusted CLI operations, and nothing grants automatically.

## 12. Compatibility and authority conditions (F48-01)

Review condition on this plan, accepted. **Keeping the capability number at 4 does not by itself make the migration compatible.** The capability check protects against runtimes and tools that do not know a capability; it says nothing about an additive migration that every existing component must tolerate. Each item below is a condition for implementation acceptance. None has been demonstrated. "Read" means read in source at `872cf04`; it is a reason to expect a result, not the result.

| #   | Must be demonstrated                                                                                                                                                                                                                                                                                                                                  | What is known today                                                                                                                                                                                                                    | How to demonstrate                                                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Migration journal.** The new migration is the next journal entry; the deployed player build, `db:migrate`, `db:verify` and the recovery tools accept a database whose journal is one entry longer than they were built with                                                                                                                         | Read: several tools and tests read the journal (`scripts/verify-database.ts`, the recovery and rollback integration tests, the disposable guards). Whether any of them pins the exact entry count or last tag has **not** been checked | Run each against a disposable database with the migration applied, using the current `main` build of the tool                                                    |
| 2   | **`db:verify`.** The existing script still passes unchanged, and the extended script asserts the new objects                                                                                                                                                                                                                                          | Read: it checks a fixed list of tables and functions, the runtime role's attributes and that the runtime role has no memberships. It does not appear to fail on an unknown table, role or function. Unconfirmed                        | Run the unmodified script, then the extended one                                                                                                                 |
| 3   | **Backup and empty-target check.** A v4 backup of the migrated database succeeds; a restore into a freshly migrated target passes the empty-target check and leaves `administrators` empty                                                                                                                                                            | Read: the table lists are hard-coded and unknown tables are skipped (`sharing-recovery.ts:45-52, 792-804`). A new _role_ and new _functions_ in the target are not covered by anything read so far                                     | Backup, restore and compare on disposable databases                                                                                                              |
| 4   | **Runtime compatibility.** The existing player deployment, unchanged, behaves identically against the migrated database                                                                                                                                                                                                                               | Expected, because nothing it calls changes. Not shown                                                                                                                                                                                  | The existing integration suites and browser checks against the migrated disposable database, with the current `main` build                                       |
| 5   | **Rollback.** Rolling the deployment back to the current player build leaves a working installation and no reachable admin surface                                                                                                                                                                                                                    | Read: older builds have no `/admin` route. The admin role and its connection variable would remain configured                                                                                                                          | Deploy-rollback rehearsal on a Preview against a disposable database; confirm the admin variable can be removed without a redeploy of the player build mattering |
| 6   | **Account purge.** `db:purge-account` still completes and verifies, and removes the account's `administrators` row                                                                                                                                                                                                                                    | Read: purge uses fixed table lists (`account-lifecycle.ts`, `team-sharing/purge.ts`). The new table is in none of them until this increment adds it                                                                                    | Purge an administrator account and a non-administrator account; assert both outcomes                                                                             |
| 7   | **Runtime grants unchanged.** `edenforge_runtime` has exactly the privileges it has today, including through PUBLIC                                                                                                                                                                                                                                   | Functions are executable by PUBLIC by default, so one missed `REVOKE` would grant the runtime role an admin function                                                                                                                   | Catalog comparison before and after the migration, role by role and function by function                                                                         |
| 8   | **No accidental restoration of authority.** No migration, seed, restore step, environment variable or first-sign-in rule creates an administrator                                                                                                                                                                                                     | By design. Application-level and provider-level restores differ; see below                                                                                                                                                             | Assert an empty table after every restore path that is rehearsed; inspect the migration                                                                          |
| 9   | **Authority follows account deletion.** `admin_actor()` refuses an actor whose digest is in `edenforge.account_deletions`, even if a live `administrators` row exists                                                                                                                                                                                 | Proposed here; not in the experiment. The player path already performs the equivalent check in `withCollectionSession`                                                                                                                 | Grant, purge without removing the row (simulated), call: refused                                                                                                 |
| 10  | **Denial in recovery and maintenance states.** `admin_actor()` refuses unless the control row reports capability 4 and state `ready`. In `disabled`, `fenced` and `restore-blocked` every admin function is refused, and in a held or fenced installation the dashboard is unavailable rather than showing counts from a database that is not serving | Proposed here; not in the experiment, whose functions did not read the control row                                                                                                                                                     | One call per state on a disposable database                                                                                                                      |

Additions to section 3 that follow from rows 9 and 10: `admin_actor()` requires, in this order, the session user, READ COMMITTED, the control row at capability 4 and state `ready`, the transaction-local actor, a live `administrators` row, and no deletion record for that actor. The read is of `edenforge.account_deletions` by the definer; the guarded `deleted_accounts` view is for the runtime role only and is not used or worked around.

Rows 1 and 2 are restated, and the evidence for row 4 is made stricter, in section 13.

### Two kinds of restore, which must not be confused

|                             | Application-level v4 restore                                                                             | Provider-level point-in-time recovery                                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| What it is                  | The repository's restore command writes a verified v4 artifact into a freshly migrated, empty target     | Neon history or a branch restored to a moment: the whole database as it was                                |
| `administrators` afterwards | **Empty.** The table is outside the cut                                                                  | **As of that moment.** A since-revoked administrator is live again                                         |
| Deletion records afterwards | Restored, and the deletion ledger is replayed                                                            | As of that moment: an account deleted later is no longer recorded as deleted                               |
| Control state afterwards    | `disabled` or `restore-blocked`, so condition 10 refuses administration until the installation is opened | Whatever it was, typically `ready`: nothing holds the installation                                         |
| Classification              | Absence of authority. Safe                                                                               | Restoration of outdated authority. Not safe by construction; handled only by the runbook step in section 7 |

Conditions 8 to 10 close the first column. Nothing in the database can close the second, because a provider restore also restores whatever the database would check against.

### Still a proposal

The mechanism that binds the actor to one transaction (section 3) has not been tested anywhere. The experiment showed only that a session-level setting is honoured on a pooled connection, which is why a binding is needed. It is a condition of acceptance like the ten above.

## 13. Reconciliation with `main` `06fe7b6` and the CI method (2026-12-14)

Read in source; nothing below has been implemented or run. Where this section differs from sections 1 to 12, this section applies.

### 13.1 Where the plan stands

- The contracts in sections 2 to 7 and the ten conditions in section 12 remain. The Production catalog query (section 8) stays as observed on 2026-12-13 and is not repeated.
- Since `872cf04`: the policy pages (A0), operator link revocation (R9) and request lookup shipped. Capability is still 4 and recovery v4. The journal holds migrations `0000` to `0015`, so A1-R adds `0016`.
- `verifiedAccount()` and `openDatabase` are unchanged. GitHub Actions now runs the database suites on PostgreSQL 17 with an owner role that mirrors the observed Neon attributes (not superuser, `BYPASSRLS`, `CREATEROLE`, `CREATEDB`).

### 13.2 Technical changes

| #   | Change                                                                                                                                                                                                                                         | Reason                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `admin_overview()` is `plpgsql`, not an SQL-language function. It is still `STABLE`, names explicit columns and returns bounded output; registration figures are `null` with a reason when `neon_auth."user"` is absent.                       | An SQL function body is checked when created. Ordinary PostgreSQL, including CI and fresh restore targets, has no `neon_auth` schema, so the migration would fail there. |
| 2   | `tests/local/init.sql` adds a stand-in `neon_auth."user"` (`id uuid`, `createdAt`, `email`, `name`) owned by a separate role, with `USAGE` and `SELECT` for the owner. Sentinel emails and names must never appear in any admin result.        | The count function needs something to read in CI.                                                                                                                        |
| 3   | `edenforge_admin` is created as `0001` creates the runtime role: create if absent, then refuse unsafe attributes or memberships.                                                                                                               | Roles belong to the whole PostgreSQL cluster, and several databases in one cluster are migrated. Production had no such role on 2026-12-13.                              |
| 4   | Conditions 1 and 2 of section 12 are restated: `db:verify` from the new checkout passes on the migrated database. A previous checkout's `db:verify` refuses it (see "Migration journal limitation" below).                                     |
| 5   | The new suite runs `db:verify`.                                                                                                                                                                                                                | No CI suite runs it today.                                                                                                                                               |
| 6   | New `EDENFORGE_ADMIN_DATABASE_URL` (and its test form in `tests/local/env.mjs`), validated like the runtime URL with user exactly `edenforge_admin`.                                                                                           | Section 5, adapted to the local driver.                                                                                                                                  |
| 7   | The server function takes the identity check as a parameter, defaulting to `verifiedAccount`. Boundary tests live in the integration suite.                                                                                                    | The runner has no module mocking, and no workflow runs `pnpm test`.                                                                                                      |
| 8   | The dashboard view takes a typed overview value; a development-only page renders every state from synthetic fixtures and is a 404 in production builds.                                                                                        | The interface can be checked without a database or Docker on the owner's computer.                                                                                       |
| 9   | New suite `admin-overview` in `tests/local/suites.json`.                                                                                                                                                                                       | One more CI job.                                                                                                                                                         |
| 10  | Metric states are disjoint. Links: revoked, else expired, else active. Requests: expired when `expires_at <= now()`, else by `status`. Proposals: `active` or `withdrawn`, with `hidden` counted separately.                                   | Section 6 did not define the overlaps.                                                                                                                                   |
| 11  | Database size is labelled logical and never compared with a provider quota.                                                                                                                                                                    | The provider meters something else.                                                                                                                                      |
| 12  | The `neon_auth` stand-in is strictly test-only: it lives in `tests/local/`, and no file under `drizzle/` creates, alters, grants on or writes to anything in `neon_auth`. The new suite asserts this. No Production migration ever creates it. | In Production the schema belongs to the provider.                                                                                                                        |
| 13  | Boundary tests assert that signed out, signed in without authority and an unknown address give the same status and page.                                                                                                                       | Owner decisions 2 and 3 of section 11.                                                                                                                                   |

**Migration journal limitation.** `scripts/verify-database.ts` compares the applied journal with the one in its own checkout, so the previous version of `db:verify` rejects a database migrated to `0016`. This is a limitation of an operator tool. It is not proof that the player runtime is incompatible, and it is not proof that it is compatible: no file under `src/` reads the migration journal (searched at `06fe7b6`), but runtime behaviour has to be shown on its own. After the Production migration, verification is run from the new checkout.

**Player-runtime compatibility (condition 4), shown independently of `db:verify`.** Run the existing player integration suites of the pre-`0016` commit, code and tests unchanged, against databases migrated through `0016` (only the `drizzle/` folder taken from the new commit). Some of those tests read the journal themselves, so whether they run unaltered with the longer journal is **not yet checked**; any that cannot is listed with its reason, never silently skipped. Add the before-and-after comparison of `edenforge_runtime` grants. This is one-time evidence for the database pull request, not a permanent CI job.

### 13.3 What CI can and cannot show

**Ordinary PostgreSQL (GitHub Actions):** role attributes and execute-only grants; runtime grants unchanged; PUBLIC execute absent; forced RLS; READ COMMITTED; the transaction-local actor binding; revocation on an open connection and the revoke-while-running limit; no-login plus terminate; every control state; deleted-account refusal; purge; backup and restore leaving `administrators` empty; no automatic regrant; the existing suites on the migrated schema; and the previous player code against the migrated schema (condition 4, above). None of this verifies managed Neon Auth or the Neon pooler.

**Condition 5 (rollback)** no longer needs a Preview: an older build has no `/admin` route and the new database objects are inert. A Vercel rollback itself is not rehearsed.

**Neon or provider behaviour that CI does not show:**

- the real `neon_auth` schema, its ownership and the owner's grants (observed on 2026-12-13; a provider upgrade could change them);
- the Neon pooler and serverless driver, including `edenforge_admin` logging in through them;
- Google and Discord sign-in, fresh session verification and provider-side session revocation;
- the pooler's behaviour after no-login and terminate (observed once);
- provider point-in-time restore, which brings back old administrator grants (section 7);
- metered storage and other quotas.

No Preview or Neon branch is proposed. The first evidence for these is a smoke test after a separately approved Production release, using only the owner's account: `/admin` is a 404 signed out and signed in **before** the grant, and shows the overview after it.

### 13.4 Still open

- **F-ADMIN-02:** the application identity boundary is unbuilt. It needs implementation, the tests above and independent security review. It is not closed by CI alone.
- **F48-01:** every condition of section 12 is still undemonstrated.
- **F-ADMIN-01:** open. It does not block A1-R. Most of its rehearsal (application-level restore and compatibility cases) can run in CI instead of on QA branches; provider-level restore cannot.
- **F-ADMIN-03:** accepted directionally; belongs to the sanctions increment.
- Owner decisions (2026-12-14) are recorded in section 11. None is open.

### 13.5 Sequence after a design is chosen

1. **Database pull request:** migration `0016`, `db:admin`, purge and `db:verify` changes, CI stand-in, the `admin-overview` suite and the player-runtime compatibility evidence.
2. **Application pull request:** server module, route and gate, boundary tests, the chosen design with its fixtures; browser checks at 390, 768, 1280 and 1600 px in both themes.
3. Independent security review of both.
4. Release, each step approved separately: fresh backup, Production migration, admin role password, Vercel variable, deployment, pre-grant 404 check, `db:admin grant`, smoke test.

### 13.6 Later increments

Unchanged order: capability 5 with recovery v5 and audit history; read-only users and public content; sanctions and suspensions; shared-link and Strategy Request moderation and platform controls; reports. A1-R keeps the path open: the same role, `administrators` table (never part of the backup), route shell and per-call authority check. Mutations first need recovery v5, audit in the same transaction and the revocation lock of section 3.

## 14. Selected design and database increment (2026-12-14)

### 14.1 Design: C+

Reference: [the three-direction design artifact](https://claude.ai/artifact/J2ngtCtp42XpaSaLGbQL1B) (private to the owner; its numbers are synthetic). No further design exploration. Direction C, data-first, is the base, with A's compact tables, efficient desktop layout and persistent sidebar, and B's restrained Codex identity, serif headings and gold separators.

Refinements, binding for the application increment:

1. Registered users is at least as prominent as today's registrations.
2. Today (partial UTC day) and yesterday (complete) are clearly distinguished.
3. The registration chart keeps the 7 and 30 day ranges.
4. Less chart height and no duplicated daily tables, especially on mobile.
5. Compact tables for Cloud, published links, Strategy Requests and proposals.
6. Definitions behind disclosures, not repeated blocks.
7. Persistent desktop sidebar; compact navigation on smaller screens.
8. Later destinations stay unavailable.
9. The static label "Owner"; no account name, email or identifier.
10. Logical database size and the provider-console links stay separate.

EdenForge Design System 2.0 only, both themes. In the light theme `text-3` on `sunken` and `warning` on `warning-tint` were reported below AA; use existing pairs that pass, and measure them.

### 14.2 Definitions checked against the implementation

| Figure                           | What `admin_overview()` counts                                                                                                                                           | Difference from sections 6 and 13.2                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Registered users                 | Rows of `neon_auth."user"` whose account has no deletion record                                                                                                          | A purged account whose provider user is not deleted yet is not counted                                                                                 |
| Today, yesterday, 7 and 30 days  | `createdAt` by UTC calendar day; 7 and 30 include today. `yesterday` is null when nobody had registered by then; days before the first surviving registration are absent | `yesterday` is new                                                                                                                                     |
| Accounts using Cloud collections | Revision rows with `revision > 0`                                                                                                                                        | A publish attempt leaves a row at revision 0, which is not a saved collection                                                                          |
| Cloud teams                      | Rows of `teams`; distinct accounts                                                                                                                                       | None                                                                                                                                                   |
| Links                            | Revoked, else expired, else active. Only stored rows: the application prunes old revoked and expired collection links                                                    | None, but revoked and expired are not lifetime totals                                                                                                  |
| Strategy Requests                | Closed, else expired, else open                                                                                                                                          | **Reverses 13.2 row 10.** The owner view, the contributor view and the public page decide closed first; only the operator lookup decides expired first |
| Proposals                        | All rows; `active` and `withdrawn` by state; `hidden` across both                                                                                                        | None                                                                                                                                                   |
| Active public links              | Active collection links, active team links, open requests                                                                                                                | A closed or expired request's page shows only its title and state                                                                                      |
| Database size                    | `pg_database_size`, logical                                                                                                                                              | None                                                                                                                                                   |

### 14.3 As built

- Migration `0016_platform_administration.sql`: the role, `edenforge.administrators`, `admin_actor()` and `admin_overview()`. `pnpm db:admin`, account purge, `db:verify` and the `edenforge_admin` connection checks.
- The `neon_auth` stand-in lives in `tests/local/init.sql`, in a database of its own.
- The owner tools must declare `edenforge.maintenance_capability`, or the recovery write guard refuses their writes.
- The admin login can also name three functions that were already executable by PUBLIC (`keep_source_fenced`, `recovery_write_guard`, `legacy_account_guard`). The first two are trigger functions and the third refuses every role but the runtime. Their grants were left as they are, so that runtime permissions do not change.
- The previous build's `db:admin` does not exist and its purge does not remove an `administrators` row. The authority check refuses a purged account in any case.

### 14.4 Evidence on ordinary PostgreSQL 17 (GitHub Actions)

Compatibility run [49307351457](https://github.com/alejandrowp3/edenforge/actions/runs/49307351457): code and tests of `main` `4106f13` (before 0016), with only `drizzle/` taken from the database branch. All 16 player and operator suites passed: 66 tests, 0 failures, 2 skips of the managed-Auth case (run twice, by the suite job and the Docker-runner job). No suite had to be changed or left out.

| F48-01 condition        | Evidence                                                                               | Limit                                                   |
| ----------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1 Journal               | The previous `db:migrate` finds nothing to do; the previous recovery suites pass       | —                                                       |
| 2 `db:verify`           | Passes from the new checkout; refuses with the previous journal (operator-tool limit)  | —                                                       |
| 3 Backup and restore    | Recovery rehearsal: a target with administrator records is refused; restores add none  | Application-level v4 restore only                       |
| 4 Runtime compatibility | Compatibility run; runtime privileges compared before and after 0016                   | Not the Neon pooler or driver                           |
| 5 Rollback              | Previous code runs on the new schema                                                   | No Vercel rollback rehearsed                            |
| 6 Purge                 | Removes that account's grants and no other                                             | —                                                       |
| 7 Runtime grants        | Identical before and after                                                             | —                                                       |
| 8 No restored authority | Empty after migration, seed and restore; a restored installation refuses until granted | A provider point-in-time restore brings old grants back |
| 9 Deleted account       | Refused while a live grant remains                                                     | —                                                       |
| 10 Control states       | `disabled`, `restore-blocked` and `fenced` refused                                     | —                                                       |

The actor binding of section 3 is shown: absent, another actor, session-level and earlier-transaction values are refused. Still open: F-ADMIN-02 (application identity boundary, not built), F-ADMIN-01, and independent review of this increment.

**F65-01 (independent review of `0435606`, HIGH): authority already on a restore target.** The backup excludes `administrators` and the empty-target check did not read it, so a disabled target holding records but no player data would have kept that authority over the restored data. Found by reading the source, not reproduced against the earlier head. Corrected in two places, deleting nothing and leaving the v4 format unchanged:

- the restore command refuses a target that holds any administrator record, in both of its transactions and under the recovery lock;
- `0016` refuses the move to `restore-blocked` while a record exists. Every restore begins with that move, including the command of a checkout from before `0016`, which has no check of its own. The rehearsal issues that statement directly; it does not run the old build.

Player-runtime compatibility is unaffected, so the run above was not repeated: the runtime cannot change the control state. This says nothing about provider point-in-time restore, which returns the database, records included, as it was.

### 14.5 Application increment, as built

`/admin` outside the player layout, `src/server/admin/identity.ts` and `overview.ts`, the view in `src/features/admin/`, and `/admin-preview` for development. Read-only: no API route, server action or form.

- **The gate is in the page, and the refusal is shaped before it.** Next does not render a `notFound()` thrown by a dynamic page on the server: it sends an empty error document without styles, unlike the 404 of an unknown address. So `src/proxy.ts` makes the same check first and rewrites a refused request to an address that does not exist, which gets the standard page with `private, no-store`. The page repeats the check and is what protects the data; an administrator is therefore verified twice per load.
- **No layout or loading file.** A layout would wrap the 404 of a refused visitor, and a `loading.tsx` would answer 200 before the check. The loading state is shown only while an administrator refreshes.
- **Identity in a server-rendered page.** `verifiedAccount()` uses the Next adapter, which writes a cookie when the provider refreshes the session; a page may not, so the check would fail for a legitimate administrator. The page asks the provider the same uncached question through `createAuthServer` of the same SDK, discards the cookies and applies the same validation (`accountFrom`). Player routes are unchanged.
- **Answers.** Standard 404 until the database has accepted the actor; after that, a result that does not validate shows the error state. Logs carry an error class and SQLSTATE only.
- **Deviation from 13.2 row 7.** The server function takes no identity parameter. The suite drives the built application with the real SDK against a stand-in provider (`tests/local/fake-auth.mjs`, preloaded into the test server only).
- **Evidence.** Suite `admin-route`: the boundary cases, cache and robots headers, flight requests, connection cleanup, the production 404 of the fixtures, and in CI browser checks (four widths, both themes, contrast, keyboard, reduced motion, states) with screenshots as a run artifact.

Not shown by it: managed Neon Auth (real sessions, refresh, Google and Discord, revocation), the Neon pooler and serverless driver for `edenforge_admin`, Vercel's handling of the headers, and a real screen reader. F-ADMIN-02 stays open until independent review.
