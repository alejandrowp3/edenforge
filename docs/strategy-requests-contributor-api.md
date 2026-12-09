# Strategy Requests — contributor service and API (P4)

What P4 ships, how to turn it on, and what its evidence does and does not cover.
The approved technical plan remains the design; this records the surface,
alongside the P3 requester surface in `docs/strategy-requests-api.md`.

## Turning it on

The same two variables as P3, and the same gates underneath them:
`EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1` enables the routes, and schema and
recovery capability 4, a recorded activation, and an installation that is
neither fenced nor restore-blocked are all still required. Every one of those
refuses identically with 503 `strategy-requests-unavailable`, settled before any
capability-4-only column is named, and an unavailable **installation** stays
distinct from an unavailable **link** (404 `request-unavailable`).

## Endpoints

All responses are `private, no-store` with `no-referrer` and `noindex, nofollow`.
Errors are `{ "error": "<code>" }` and never carry database text, tokens,
proposal content or account identifiers.

| Route                                      | Method | Who        | Body                                   | Answers                                             |
| ------------------------------------------ | ------ | ---------- | -------------------------------------- | --------------------------------------------------- |
| `/api/strategy-requests/contributions`     | GET    | the author | — (`?before=<uuid>` pages)             | the author's own proposals and their derived status |
| `/api/strategy-requests/contributions`     | POST   | the author | `{action:"command"}`                   | submit, edit or withdraw one proposal               |
| `/api/strategy-requests/[id]/proposals`    | GET    | the owner  | — (`?filter=all\|new\|hidden&before=`) | the request's proposals under one filter            |
| `/api/strategy-requests/[id]/contributors` | GET    | the owner  | —                                      | the moderation roster: handles, aliases, blocks     |
| `/api/strategy-requests/[id]/moderation`   | POST   | the owner  | `{action:"command"}`                   | hide, restore, block, unblock, seen, save           |

The session is verified fresh on every call and pinned with the
`X-EdenForge-Account` header. The P3 requester routes and
`src/features/strategy-requests/api.ts` are unchanged: the contributor contract
lives in `contributor-api.ts` and the review contract in `review-api.ts`, both
new modules, so P5 keeps building against the merged P3 transport. The only
additions to the shared P3 module are new entries in the error-code and
error-message tables, which no existing client reads exhaustively.

Two bounded bodies: a contributor command may carry an envelope at its ceiling
(`limits.proposalBytes + 16 KB`), while a moderation or marker command carries
identifiers and revisions only (4 KB).

## Contributor commands

`submit`, `revise` and `withdraw` go through
`edenforge.strategy_proposal_command` (migration `0015`), which owns the link
capability, request status and expiry, the current snapshot version, the
proposal revision, ownership of the proposal, blocks, the per-request and
per-contributor caps, the daily proposal budget, bounded receipts and recovery
fencing. The service decides what a command says and re-implements none of it.
Submission reuses the merged P2 primitive `strategy_submit_proposal` for
enrollment, caps and the budget.

- A command's identity is a client-generated UUIDv7, whose own timestamp derives
  the receipt deadline. Nothing in the fingerprint comes from a mutable row, the
  clock or the keyring: the link digest is the author's capability rather than
  something they typed, so it is passed beside the input and excluded, and a
  retry after the link was replaced still replays its original result.
- A replay returns the original result whatever has happened since, including
  after a later edit or a withdrawal. The same identity with different input is
  `command-conflict`. An identity outside the replay window is `command-expired`.
- The recovery generation is checked before any receipt is looked up, so a
  command bound to a generation this installation no longer has is
  `stale-generation` and never reaches a receipt.
- An edit rebases onto the current snapshot and replaces only what the author
  sent: every supported formation, sidekick, explanation, guidance and video
  field is stored and read back unchanged. A previous alias is kept in the
  contributor's `alias_history` for the requester's moderation, and the stable
  per-request handle never changes.
- `snapshot-stale` carries `currentVersion` and `proposal-conflict` carries
  `currentRevision`. Both are read through the author's own authorized read
  model, after the refusal, inside a savepoint, so the refusal itself is still
  settled by the database.
- Withdrawal is irreversible: the content, its guidance and its videos are
  replaced by the approved tombstone `{"version":1,"withdrawn":true}` and no edit
  brings them back. The row stays, so accounting and recovery remain
  deterministic. A closed, expired or blocked request never stands in the way of
  an author withdrawing their own content.

## Moderation and markers

Hiding, restoring, blocking and unblocking reuse the merged
`strategy_request_command` unchanged, so they keep its receipts, expected
revisions, quotas and fencing. Blocking names a **stable handle**; the server
turns it into the identity that handle stands for, so moderation follows the
account and never the alias, and the account itself never travels on the wire.

Moderation is enforced by the read functions, not by UI filtering: `all` and
`new` cannot be asked for a hidden proposal or one of a blocked identity at all,
and only `hidden` returns them. The author is told one thing in either case —
`not-shown` — so a hide cannot be told from a block.

The two markers go through `edenforge.strategy_marker_command`. `seen` takes the
greatest revision and never regresses; a marker naming a revision the row has
not reached is clamped to it. `save` is monotonic and target-state idempotent,
and records only that a save happened at that revision: whether an independent
saved team still exists is Save to my teams, which is P9 and out of scope here.

## Migration `0015`

Additive only. It widens two check constraints
(`strategy_commands.operation` gains `submit`, `revise`, `withdraw`, `seen`,
`save`; `strategy_write_budget.kind` gains `marker`) and adds five functions:
`strategy_contributions`, `strategy_request_proposals`,
`strategy_request_roster`, `strategy_proposal_command` and
`strategy_marker_command`. It changes no merged function, no table and no
policy, and it adds no table, so recovery v4 needs no new inventory — only the
new budget kind in the row schema.

Markers get a budget of their own (200 a day) rather than spending the
requester's ten request writes; the author's three mutations spend the existing
proposal budget of twenty.

Lock order is uniform: every command takes the request row before the proposal
row, so the author's and the requester's commands cannot deadlock against each
other. One author's proposal commands are serialized on a per-account advisory
lock, so concurrent duplicates settle as a replay rather than a key failure.

## Evidence

| Suite                     | Covers                                                                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test:strategy-p4`   | the contributor and review services against a disposable Neon Development database, migrated in stages: a real capability-3 schema, 0015 before activation, then activation |
| `pnpm test:strategy-http` | the four new routes over real HTTP with no database: the flag, strict parsing, the two ceilings and the privacy headers                                                     |
| `pnpm test`               | schema, payload, projection and review-MAC units                                                                                                                            |

`test:strategy-p4` needs `.env.p4.local` with
`EDENFORGE_TEST_MIGRATION_DATABASE_URL`, `EDENFORGE_TEST_DATABASE_URL` and
`EDENFORGE_P4_DISPOSABLE_COMPUTE` pointing at a disposable branch; it refuses to
run against the shared Development compute, creates its own database per run and
drops it afterwards. It starts one development server of its own, on a port it
has checked is free.

Every concurrency case accounts for **every** attempt rather than asserting that
at least one succeeded: twenty concurrent copies of one command identity,
fifteen concurrent first submissions across five accounts, the four attempts
against the three-per-author cap, and the forty-first proposal on a full
request.

### Pending

These need Managed Auth and a signed-in browser, which this increment could not
execute. They are **not** covered above and are not claimed as passed:

- A real expired or revoked session on each of the four new routes. What is
  proven over HTTP is that without a session every one answers 401
  `session-expired`, no-store, on a real capability-3 schema and on a
  capability-4 one.
- `X-EdenForge-Account` pinned against a genuine signed-in session, including a
  session that changes account mid-flight.
- Author, requester and anonymous browser contexts side by side.
- `tests/team-sharing-foundation.integration.ts` and
  `tests/team-sharing-legacy-restore.integration.ts` need
  `EDENFORGE_HISTORICAL_CHECKOUT`, a historical runtime checkout this
  environment does not hold. Both are reported as not run rather than as
  passed; they re-audit historical behaviour P4 does not touch, and the rest of
  the RB matrix was run against the migrated disposable database.
