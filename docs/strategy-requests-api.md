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
that is neither fenced nor restore-blocked. All of those refuse identically, so
none of them can be told apart from outside.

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
with a review MAC over the owner, the request, the snapshot version, the
disclosure, the canonical snapshot and the expiry, and confirmation commits that
exact snapshot. The server never re-reads the collection to publish it, so a
change made between review and confirmation is not published by accident, and a
tampered, cross-account, cross-request or superseded preview is refused.

### Commands

`create`, `refresh`, `edit`, `close`, `reopen`, `extend`, `replace` and `delete`
all go through `edenforge.strategy_request_command`, which owns receipts and
original-result replay, same-identity conflicts, expected revisions, snapshot and
link generation checks, recovery-generation fencing, the daily write budget and
the open and retained limits. The service decides what a command says and
re-implements none of it. Receipts carry identifiers and revisions only.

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

## Evidence

| Suite                     | Covers                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| `pnpm test:strategy-p3`   | the service against a disposable Neon Development database, end to end                       |
| `pnpm test:strategy-http` | the routes over real HTTP: the flag, parsing, ceilings, the resolver, rate limiting, headers |
| `pnpm test`               | schema, payload and projection units                                                         |

`test:strategy-p3` needs `.env.p3.local` with `EDENFORGE_TEST_MIGRATION_DATABASE_URL`,
`EDENFORGE_TEST_DATABASE_URL` and `EDENFORGE_P3_DISPOSABLE_COMPUTE` pointing at a
disposable branch; it refuses to run against the shared Development compute,
creates its own database per run and drops it afterwards.

### Pending

These need Managed Auth and a signed-in browser, which this increment could not
execute. They are **not** covered by the suites above:

- A real expired or revoked session on each authenticated route.
- `X-EdenForge-Account` pinned against a genuine signed-in session, including a
  session that changes account mid-flight.
- The deleted-account refusal through the HTTP layer rather than the service.
- Guest, anonymous and contributor browser contexts side by side.
