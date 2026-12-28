# Strategy Requests — requester service and API (P3)

What P3 ships, how to turn it on, and what its evidence does and does not cover.
The approved technical plan remains the design; this records the surface.

## Turning it on

| Variable                                  | Meaning                                                                             |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT` | `1` enables the routes. Absent or anything else, every route answers 503.           |
| `EDENFORGE_TEAM_SHARE_KEYRING`            | Reused, with its own derivation label. A request records the `key_version` it used. |

The flag is only the outermost gate. Underneath it the service still requires
schema and recovery capability 4, a recorded activation, and an installation
that is neither fenced nor restore-blocked. All of those refuse identically with
`strategy-requests-unavailable`, so none of them can be told apart from outside,
and capability is settled before any capability-4-only column is named — a real
capability-3 schema refuses with the same code rather than failing on a column
that does not exist there.

An unavailable **installation** and an unavailable **link** are different
answers and always have been kept apart: 503 `strategy-requests-unavailable` for
the first, 404 `request-unavailable` for the second.

## Endpoints

All responses are `private, no-store` with `no-referrer` and `noindex, nofollow`.
Errors are `{ "error": "<code>" }` and never carry database text, tokens or
request content.

| Route                            | Method | Who       | Body                                    | Answers                                                    |
| -------------------------------- | ------ | --------- | --------------------------------------- | ---------------------------------------------------------- |
| `/api/strategy-requests`         | GET    | the owner | —                                       | the owner's requests, unread counts, generation            |
| `/api/strategy-requests`         | POST   | the owner | `{action:"preview"\|"command"\|"link"}` | a reviewed snapshot, a command result, or the current link |
| `/api/strategy-requests/[id]`    | GET    | the owner | —                                       | one request with its snapshot and history                  |
| `/api/strategy-requests/resolve` | POST   | anyone    | `{token}`                               | `open`, `closed`, `expired`, or 404                        |

The owner's session is verified fresh on every call and pinned with the
`X-EdenForge-Account` header; a session for another account is refused rather
than served.

### Preview and confirmation

A preview projects the owner's Cloud collection, or a guest collection the
client publishes explicitly, under the disclosure the owner chose. Only owned
forms appear and undisclosed values stay unknown. The preview is authenticated
with a review MAC over the recovery generation, the owner, the request, the
snapshot version, the disclosure, the canonical snapshot and the expiry, and
confirmation commits that exact snapshot. Binding the generation means a preview
signed before a restoration cannot be confirmed after one, however the client
labels it. The server never re-reads the collection to publish it, so a
change made between review and confirmation is not published by accident, and a
tampered, cross-account, cross-request or superseded preview is refused.

The snapshot can also carry `team`, the team the requester uses now in the same
public form as a shared team, and `characters`: `owned` (only what they share) or
`any`. Both are optional and covered by the same review. On a refresh, leaving
either out keeps what is published, and `team: null` removes the team.

Every request created or refreshed from this form carries `characters`, and older
code reads snapshots strictly. After a rollback past this change those requests
are unavailable to visitors and to their owners until the newer code returns, and
a tab that still runs the newer code cannot preview. The recovery tools are just
as strict: run `pnpm db:backup` and `pnpm db:restore` from this change or later,
because an older checkout refuses the whole database once one such request exists.

### Commands

`create`, `refresh`, `edit`, `close`, `reopen`, `extend`, `replace` and `delete`
all go through `edenforge.strategy_request_command`, which owns receipts and
original-result replay, same-identity conflicts, expected revisions, snapshot and
link generation checks, recovery-generation fencing, the daily write budget and
the open and retained limits. The service decides what a command says and
re-implements none of it. Receipts carry identifiers and revisions only, and a
command result never carries a link.

A command's identity is stable, so a retry is a retry:

- An expiry is chosen in days (7, 30 or 90) and derived from the command's own
  UUIDv7 timestamp, never from the clock, so a delayed `extend` or `reopen`
  replays instead of conflicting. The approved expiry rules are unchanged: an
  expiry may not be shortened, must lie ahead, and must stay inside the window.
- The key version and token digest the server derives from the keyring are not
  client input and are excluded from the fingerprint, so a retry after a
  rotation replays. A receipt written before migration `0014` is still matched
  under its original fingerprint.
- When a live receipt already exists for a command identity, the command is
  handed straight to the database rather than authorized again, so a replay does
  not depend on the keyring still holding the key version its review was signed
  with, or on a row a later command removed. The database compares the client's
  own input and returns the original result, or refuses the retry as a conflict.

Deletion is irreversible: migration `0014` adds it to that same function so the
tombstone is written in the transaction that removes the request, which spends
the identity for good.

### Links

A link is `<origin>/r#r=<token>`, built from the trusted request origin, with the
token in the fragment so it cannot reach a path, a query string, an analytics
event or an access log. Only the authorized owner can obtain the current link.
Replacing it retires the old token and keeps the request, its proposals and its
identity. A request whose key version has left the keyring still resolves for
visitors; the owner is told to replace it rather than handed a wrong one.

### Keyring configuration (P10-B, F-P10B-02)

`EDENFORGE_TEAM_SHARE_KEYRING` is read only after the capability gate, and only
by the operations that derive or verify key material: the owner's link, preview,
and the `create`, `refresh` (first execution) and `replace` commands.

| Keyring                                        | Behavior                                                                                                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| complete                                       | everything works                                                                                                                                                                             |
| rotated, old version retained                  | existing links re-copy unchanged; new requests and replaced links use the current version                                                                                                    |
| historical version removed, valid current kept | existing links still resolve through their stored digests; re-copy answers 409 `link-unavailable` and detail reports `keyVersionAvailable: false`; Replace works with the current key        |
| whole keyring absent or invalid                | link, preview, create, first-execution refresh and replace answer 503 `strategy-requests-unavailable`, writing nothing; detail, resolve, edit, close, reopen, extend and delete keep working |
| any, on S3 or an unactivated S4                | every operation answers 503 `strategy-requests-unavailable`: the gate runs first                                                                                                             |

Removing an old historical key while a valid current key remains differs from losing the keyring: Replace needs a valid current key, so it works in the first case and answers 503 in the second.

The response never says why the keyring is unusable. Nothing is repaired: no
fallback key is made, no missing version is regenerated and no stored digest is
changed. A committed command replays its original result once a valid keyring is
back; while it is missing, a retry that needs key material is refused, not
re-executed. Before P10-B the keyring was parsed eagerly, so an absent or
invalid variable answered 500 `unexpected` even on S3.

## Evidence

| Suite                         | Covers                                                                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test:strategy-p3`       | the service and the anonymous HTTP resolver against a disposable Neon Development database, migrated in stages: a real capability-3 schema, 0013 before activation, then 0014             |
| `pnpm test:strategy-http`     | the routes over real HTTP with no database: the flag, strict parsing, the payload ceilings, resolver parity, rate limiting and the privacy headers                                        |
| `pnpm test:strategy-recovery` | a real v4 cut, ledger and restore round trip carrying a request deleted through the P3 command: the kept request, its tombstone and the refusal of the deleted identity after the restore |
| `pnpm test`                   | schema, payload, projection and review-MAC units                                                                                                                                          |

`test:strategy-p3` needs `.env.p3.local` with `EDENFORGE_TEST_MIGRATION_DATABASE_URL`,
`EDENFORGE_TEST_DATABASE_URL`, `EDENFORGE_P3_DISPOSABLE_COMPUTE` and
`EDENFORGE_QA_PROJECT_ID` pointing at a disposable EdenForge-QA branch whose
`edenforge_test` carries the `strategy-p3` marker described in
`docs/strategy-requests-p2-rehearsal.md`; it refuses any other target before
provisioning anything (`test:strategy-recovery` uses the same file and check),
creates its own database per run and drops it afterwards. It starts one
development server of its own, on a port it has checked is free, and reads the
same database through it as the schema changes underneath, so the capability
matrix and every link state are answered by the real route.

`pnpm db:verify` reads the applied journal from `drizzle/meta/_journal.json` rather
than a hardcoded count: a capability-3 bridge installation must hold exactly the
migrations before Strategy Requests, and a capability-4 one must hold the whole
journal of this checkout. Migration 0013 constrains the control row to
capability 4, so a capability-3 installation cannot exist past the bridge.

### Pending

These need Managed Auth and a signed-in browser, which this increment could not
execute. They are **not** covered by the suites above and are not claimed as
passed:

- A real expired or revoked session on each authenticated route. What is proven
  over HTTP today is that without a session every protected route answers 401
  `session-expired`, no-store, on every schema state.
- `X-EdenForge-Account` pinned against a genuine signed-in session, including a
  session that changes account mid-flight.
- The deleted-account refusal on the protected routes through HTTP rather than
  through the service. Anonymous resolution of a deleted requester's link is
  proven over HTTP.
- Guest, anonymous and contributor browser contexts side by side.
