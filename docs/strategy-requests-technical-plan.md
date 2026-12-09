# Strategy Requests (EdenForge 2.1) — technical plan

Status: planning. Authorizes no application code, migration or Production change. Product contracts and decisions D1–D16 are in `docs/strategy-requests-discovery.md` (reconciled with the design baseline in §14 of that document). **Every numeric limit here is provisional until measured** (§15, M1–M5).

**Approvals recorded (review of 0c6bbbd):** the visual design is explicitly approved by Alejandro; X1, X2 and X3 (§16) are accepted as the recommended product direction. D1–D16, PublicTeam v1 compatibility, YouTube attachments and the future Character Build extension are preserved. Findings F1–F6 of that review are resolved in this revision (resolution matrix in §18).

Baseline for this plan: `main` at `6b063ef` plus the Team Sharing copy work on `feat/team-sharing-copy` (`23aaf86`), which is already in the repository this plan was written against. The 2.0 audit is not reopened; this plan reuses its evidence (recovery v3, fenced ledger, purge, resolver, staged release).

## 0. Design baseline (frozen)

The refined Claude Design prototype is the visual and interaction reference. It is not production code and its mock behavior is not a security or persistence contract. Visual design approved by Alejandro.

| Item             | Value                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artifact         | https://claude.ai/artifact/GiSPNWAuT183xWZm7pXrjG#page-Strategy-Requests                                                                                          |
| Served version   | `1796783725-40c6` (read 2026-12-08). Our publish was `1796782786-d1cc`; the page content is identical apart from the `&` → `&amp;` normalization of the font link |
| Page file        | `project/Strategy Requests.dc.html`, 142,074 bytes, sha256 `e6d1fb9bf221a4b14d144c4e962531c99ba0b8ad60c108806a21990a98a6fd6f`                                     |
| Exported package | `C:\Users\aleja\Documents\PP\EdenForge-design-handoff\07-requests-refinement\` (outside Git: contains third-party artwork)                                        |
| Archive          | `EdenForge-strategy-requests-refinement.zip`, sha256 `3cd8fe52b5630c0d985ddee97b2dffe308ab60465bedca5b1ae923ce00105157`                                           |

Source hashes (sha256) inside the package:

```
60f785b9c0e63c4701e1ef99cbb3fbb084ef006ead965fb1b54848864ab23226  prototype/Strategy Requests.html   (standalone build)
7c30e7219400ea6af8e615d3f0430329507a6baad458a28c319f1aaa7738591d  source/Strategy Requests.dc.html    (as we published)
1f51be1884bf5205f1f374a967e2562884bf652710654f32725d699fcacd2402  source/app1.js   data model and mock store
573d03000627299c3f17beb0887ed46485c804c15c68f69667e36b8124cffdbb  source/app2.js   shared views, reader, workspace, detail, review
08a57e973d8bed01c9a2546315adc4d9c4b4a6284f1ad394c790087a2ee1d1cf  source/app3.js   public page, builder, dialogs
28ad3664e79adac5c8d238f6977587c4d8a446fc978e4cf7915b7a7813c963e5  source/app4.js   render, actions, controls
1ac203ca2fb2e207de389b0069f640f8a79f948cb56827106cc0bb228870a0d5  source/style.css
d6affeff50a1dfb65eb640cc0f4d82eb46e271bf7a27c30effe924302830be74  source/shell.html
012ab8d6abdf96b462b937babc4494c3e924d2ab1d7d1c5daac181c72d6147b1  CHANGELOG.md
```

Evidence read for this plan: the standalone source (state model in `app1.js`, actions in `app4.js`), the changelog and its test list (91 scripted checks across three journeys, a 104-combination layout scan, keyboard and reduced-motion checks), and a live artifact page comparison. Test evidence was produced against the standalone build only; the artifact host, other browsers and assistive technology were not exercised. `docs/strategy-requests-design-evidence.md` keeps the changelog in Git; screenshots and artwork stay out of Git.

Rules for implementers: preserve the Traveller's Codex identity, typography, tokens, spacing, motion and responsive layouts; reproduce behavior, not prototype code; where the prototype and a security, persistence or product contract conflict, the contract wins and the difference is listed in §14 of the discovery document.

## 1. Conventions taken from the repository

- **Production domain:** `https://edenforge.vercel.app`. Share links are `https://edenforge.vercel.app/r#r=<token>` (token in the fragment, never in the path or query). Build links from the request origin in code; never hard-code the domain.
- **Routes**, following `/s` (collection) and `/t` (team): public request page `/r`; signed-in workspace `/requests` in the `(codex)` route group (`/requests?r=<id>` for detail); APIs `/api/strategy-requests` (owner and contributor commands, `no-store`) and `/api/strategy-requests/resolve` (POST, token in the body, as `/api/team-shares/resolve`). `next.config.ts` extends the existing `/s`, `/t` header block to `/r` (`Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`).
- **Navigation:** the shell has four items today (My Collection, Shared view, Team Builder, Character Build). Requests becomes the fifth. The prototype shell shows four with Character Build moved to a "future reference" group; that was a simplification of the mock, not a design change. The bottom bar at 320 px with five items must be verified (§13, R1).
- **Server layout:** a new `src/server/strategy-requests/` directory mirrors `src/server/team-sharing/` (`crypto.ts`, `service.ts`, `http.ts`, `purge.ts`); features in `src/features/strategy-requests/`.
- **Flags:** `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1` (absent in Production until the gates in §12), same pattern as `EDENFORGE_TEAM_SHARING_DEVELOPMENT`.

## 2. Domain contracts

All schemas are Zod `strictObject`, versioned, with null-character and size checks, in `src/features/strategy-requests/` (pure, no database, shared by client preview and server).

### 2.1 Proposal envelope v1

```ts
Envelope = {
  version: 1,
  team: PublicTeam,                  // unchanged PublicTeam v1; short explanation = team.strategyNotes
  guidance?: {
    phases: Phase[]                  // ≤ 6 (provisional); absent = quick contribution
  },
  videos?: VideoRef[]                // ≤ 3 (provisional)
}
Phase     = { title?: string(≤60), steps: Step[] }          // steps ≤ 20 per phase, ≤ 40 total (provisional)
Step      = { text: string(≤400), turn?: int 1..99, actors?: int[] (unique, each 0..5, ≤ 6), anotherForce?: boolean }
VideoRef  = { id: /^[A-Za-z0-9_-]{11}$/, start?: int 0..43199, note?: string(≤200) }
```

- **Ordered steps are independent of turn numbers.** Order is the array order and is the only ordering. `turn` is an optional display label, may repeat, need not be monotonic and is never validated against order. Several consecutive steps with the same `turn` are rendered as one turn group; several `actors` can act in one step. This matches the prototype (steps numbered 1..n, turn labels as separate rectangles).
- A step may have no text only if it has `actors` or `anotherForce`; an empty step is dropped on save. A step whose `actors` references an empty slot is accepted (the slot can change); the reader omits missing actors.
- `PublicTeam.name` is required by the existing schema. A proposal with no team name stores `"Team by <alias>"` truncated to 120. Slot `intent` and assignment `notes` stay optional and are not used by the prototype.
- **Main and Sub Sidekicks** use the existing `sidekicks: {main, sub}` references (catalog or user-defined). The prototype picks from the catalog list; user-defined remains allowed and is a later enhancement of the builder, not required for the first release.
- **Character Build** stays a reserved extension (§10 of the discovery document): no equipment IDs, no table or constraint depends on future fields, readers hide a newer `version` instead of failing. The UI shows only the reserved note the prototype shows.
- The database validates only: JSON object type, byte size, `version` value. Shape is validated in the service. This keeps rollback and Character Build additive.

### 2.2 Request and snapshot

```ts
RequestInput = { title(≤120), description(≤2000), constraints?: string[] (≤8, each ≤120), videos?: VideoRef[],
                 expiresInDays: 7|30|90, disclosure: { stellar, rarity, points }, source: 'cloud'|'guest-published' }
Snapshot     = { version: 1, disclosure, forms: [{ formId, awakened: boolean|null, rarity: int|null, points: int|null }] }
```

- **Unknown is a stored value.** An undisclosed field is `null` and renders "unknown"; it is never `false` or `0`. A disclosed `false` renders "Not awakened". Forms with ownership `not owned`, `unrecorded` or `unknown` are never included, so "Not shared as owned" is the only thing a visitor can learn about them (never "not owned").
- Prototype titles are ≤120; the discovery document said 80 and the prototype's long-title case is about 115 characters. Use 120 (provisional).
- Request videos and constraints are columns of the request row. Constraints become a list because the prototype renders them as bullets.

### 2.3 Parser

`parseYouTubeReference(input, { startOverride? })` is pure, shared and unit-tested against the exact accepted and rejected forms in discovery §7.1 and the prototype's messages (embed HTML, non-YouTube host, no valid ID, ignored timestamp). `m:ss` and `h:mm:ss` start inputs (prototype) normalize to whole seconds, bound 0..43199.

### 2.4 Error codes (stable, no free-text leakage)

`request-unavailable` (missing, expired-beyond-grace, replaced token, deleted, fenced; identical response), `request-closed`, `snapshot-stale` (409, carries `currentVersion`), `proposal-conflict` (409, carries `currentRevision`), `quota-exceeded`, `limit-reached`, `command-conflict`, `command-expired`, `request-exists`, `revision-conflict`, `expiry-required`, `not-accepting` (blocked or other per-contributor refusal; deliberately generic), `invalid-input`, `payload-too-large`, `video-invalid`.

## 3. Database schema (migration `0013`, increment P2b)

All tables in schema `edenforge`, RLS enabled and forced, `recovery_owner` policy for the migration owner (pattern of `0010`), account scoping by `current_setting('edenforge.user_id', true)`, column-level `GRANT` to `edenforge_runtime`, each policy also requiring the `cloud_team_control` state check used by Team Sharing.

```
strategy_requests
  id uuid pk                              -- client-generated UUIDv7
  owner_id text not null
  title text, description text, constraints jsonb, videos jsonb      -- size/type checks only
  status text check in ('open','closed')                             -- 'expired' is derived: open and expires_at <= now
  created_at, updated_at, closed_at, expires_at timestamptz not null  -- window rule in §3.1, a trigger, not a CHECK
  link_generation int not null default 1, key_version int not null    -- token derivation inputs (§4)
  token_digest text not null unique
  snapshot jsonb not null             -- CURRENT snapshot only, <= 512 KB
  snapshot_version int not null, snapshot_refreshed_at timestamptz not null
  snapshot_history jsonb not null     -- metadata only: [{version, at, forms, disclosure}] <= 32 entries; no form data
  revision int not null               -- optimistic concurrency
  next_handle int not null default 1  -- monotonic handle allocator (§3.2)

strategy_request_contributors         -- identity of a contributor within ONE request (F5)
  request_id uuid fk on delete cascade, contributor_id text not null
  handle int not null check (handle >= 1)
  alias_history jsonb not null        -- <= 3 previous aliases, requester-visible for moderation
  created_at timestamptz not null
  pk (request_id, contributor_id), unique (request_id, handle)

strategy_proposals
  id uuid pk (client-generated UUIDv7), request_id uuid not null, contributor_id text not null
  foreign key (request_id, contributor_id) references strategy_request_contributors on delete cascade
  alias text (<= 40)
  content jsonb                       -- Envelope; replaced by a tombstone object when withdrawn
  snapshot_version int not null, revision int not null
  state text check in ('active','withdrawn'); hidden boolean not null default false
  requester_seen_revision int not null default 0       -- unread = revision > requester_seen_revision
  requester_saved_at timestamptz, requester_saved_revision int
  created_at, updated_at

strategy_request_blocks (request_id, contributor_id, created_at; pk both; fk to strategy_request_contributors on delete cascade)

strategy_request_deletions            -- irreversible-deletion tombstones, pattern of team_deletions (F3)
  request_digest text pk (sha256 of request id), deleted_at timestamptz

strategy_commands                     -- durable command receipts (F4, §6), pattern of team_share_receipts
  owner_id text, command_id uuid (UUIDv7), operation text, subject_id uuid
  request_hash text not null, result jsonb not null (<= 2 KB), created_at, expires_at
  pk (owner_id, command_id)
strategy_command_counts (owner_id pk, receipts int)   -- bounded inventory, pattern of team_share_receipt_counts

strategy_write_budget (owner_id text, day date, kind text check in ('request','proposal'), count int, pk (owner_id, day, kind))
```

- **Indexes:** `strategy_requests (owner_id, created_at desc)`, unique `token_digest`, `strategy_proposals (request_id, state, hidden)`, `strategy_proposals (contributor_id, updated_at desc)`, `strategy_request_blocks (contributor_id)`, `strategy_commands (expires_at)`. Unread count uses `(request_id) where state='active' and not hidden and revision > requester_seen_revision`.
- **Caps** (≤3 active proposals per contributor per request, ≤40 per request, ≤5 open and ≤30 retained requests per owner) are enforced inside the command transaction after locking the request row `FOR UPDATE` (per-owner caps under the owner advisory lock used by purge), never by read-then-insert.
- **Resolver:** `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, `STABLE STRICT`, `resolve_strategy_request(token_digest)`, checks `account_deletions`, the cloud control row and expiry; returns the full payload only when effectively open, the minimal `{title, status}` for closed or expired (D6), and nothing for anything else. Anonymous callers never read tables directly.
- **Withdrawal** sets `state='withdrawn'`, replaces `content` with a tombstone and clears videos; the row stays so accounting and recovery are deterministic. A retention purge of old tombstones is an operator command, not a release requirement.
- **Capability.** See §12 (compatibility): the migration is applied only after the bridge runtime is in Production, and then raises both capabilities to `4`.

### 3.1 Expiry window (F6)

Contract. `expires_at` is the end of the **current validity window**. At create, Extend and Reopen the owner chooses `7 | 30 | 90` days and the server sets `expires_at = statement_timestamp() + chosen days`. The 90-day maximum is a limit on **future validity from the operation**, not on total lifetime: a request may be extended repeatedly and live longer than 90 days overall, never more than 90 days ahead of the moment of the last operation.

| Operation | Allowed when                                     | Result                                                                                                                                                              |
| --------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create    | always                                           | window from now; status `open`                                                                                                                                      |
| Extend    | status `open` (unexpired or expired) or `closed` | new `expires_at` must be later than the current one and within 90 days of now; an expired open request becomes active again; a closed request stays closed          |
| Reopen    | status `closed`                                  | if `expires_at` is in the future it only flips the status; if it is past, the command must carry a window (Reopen and extend together), otherwise `expiry-required` |
| Close     | status `open`                                    | status `closed`; `expires_at` unchanged                                                                                                                             |

Database enforcement: a `BEFORE INSERT OR UPDATE OF expires_at` trigger that, **in every context except recovery**, requires `NEW.expires_at > statement_timestamp()` on create/extend/reopen and `NEW.expires_at <= statement_timestamp() + interval '90 days' + interval '1 minute'` (clock tolerance). It is deliberately not a `CHECK` (a CHECK against `created_at` would forbid legitimate extensions, and a CHECK against `now()` is not valid on stored rows). Enforcement must not depend on `current_user`: the request commands run inside `SECURITY DEFINER` functions, where `current_user` is the function owner, so a runtime-role test would never fire. The trigger therefore fires unless the transaction carries the recovery marker (`edenforge.maintenance_capability` set to the recovery value, the same guard as `0010`/`0012`, settable only by the migration owner), and each `SECURITY DEFINER` command function also validates the window explicitly before writing. The recovery context is exempt, so expired rows restore. Rows whose window has passed simply read as expired. Tests (exercised **through the SECURITY DEFINER command functions and by direct owner-role statements outside recovery**, not only through the service): extend on day 89 yields more than 90 days of total lifetime; extend or create with a date beyond 90 days is refused by the trigger even if the service is bypassed; shortening via Extend is refused; Reopen of an expired closed request without a window fails; restore of an expired request succeeds and reads as expired.

### 3.2 Contributor identity and handles (F5)

- The identity of a contributor within a request is the row `strategy_request_contributors (request_id, contributor_id)`; the handle belongs to that row, not to proposals. `unique (request_id, handle)` prevents collisions between contributors and `pk (request_id, contributor_id)` prevents two handles for one contributor.
- Allocation happens only in the `SECURITY DEFINER` function `strategy_enroll_contributor(request_id)` called from the create-proposal transaction: lock the request row `FOR UPDATE`, `INSERT … ON CONFLICT (request_id, contributor_id) DO NOTHING` with `handle = next_handle`, and increment `next_handle` only when a row was inserted. Because the request row lock serializes allocators, there is no read-then-write race; the unique constraints are the backstop. The runtime role has no direct `INSERT`/`UPDATE` on this table or on `next_handle`.
- Handles are never reused or renumbered. They survive multiple proposals, alias changes (stored on the proposal; previous aliases in `alias_history`), withdrawal, hide, block, unblock and restoration, because none of those touch the contributor row. The contributor row is removed only with the request or the contributor's account purge, and `next_handle` still never decreases. Block rows reference the contributor row, so a block cannot name an identity that never contributed.
- `db:verify` and restore verification check `next_handle > max(handle)`, handle uniqueness and that every proposal and block has its contributor row.
- Tests: 20 concurrent first proposals from 5 accounts produce handles exactly 1..5; concurrent first proposals from one account produce one row; a second and third proposal, alias edits, withdrawal, block, unblock and a backup/restore round trip keep the same handle; a deleted contributor's handle is not reassigned to the next contributor.

## 4. Request capability tokens and key rotation

- `deriveRequestToken(ring, keyVersion, owner, requestId, linkGeneration)` = `HMAC-SHA256(key[keyVersion], canonicalJson(["edenforge-strategy-request-token-v1", owner, requestId, linkGeneration]))`, first 24 bytes, base64url (32 characters, same shape as today). A distinct label guarantees a request token can never equal a team token.
- **Why not the Team Sharing derivation.** It includes the control row `generation` and a command id; v3 restore creates a new generation and empties the receipt tables, so a restored database cannot re-derive older links. The request derivation uses only values stored on the request row plus the keyring, so **the owner can re-copy a link after any restore** as long as the key version used is still in the keyring. This is the first thing proven (P2 acceptance).
- Only `token_digest` (SHA-256 of the token) is stored. The token never appears in logs, URLs other than the fragment, or API responses other than the owner's "copy link" response.
- **Replace link:** `link_generation += 1`, new digest, same request, snapshot and proposals; the previous token resolves as `request-unavailable` (the prototype's "Previous link" screen). Guarded by `expectedLinkGeneration`.
- **Keyring** `EDENFORGE_TEAM_SHARE_KEYRING` is reused (it is already a sensitive Vercel variable with a password-manager copy, runbook F2) with a new derivation label; no new secret is introduced. Rotation: add a version, make it current, keep old versions while links created with them live. `key_version` on each request row records what to re-derive with. A request whose key version is missing from the keyring still resolves (digest) but cannot be re-copied; the UI offers Replace link, which re-issues with the current key. A drill (lost variable, rotation) belongs to the gate in §12.
- **Review MAC** for create and refresh previews follows `cloudReview` with a new label, bound to `(owner, requestId, snapshotVersion|0, disclosure, canonical snapshot, expiry)`, so the preview the user confirmed is exactly what is stored.

## 5. Snapshot versioning and explicit disclosure

1. **Create:** preview (server computes the snapshot from the owner's Cloud collection revision, or from a published guest snapshot under the Team Sharing rule) → review MAC → confirmation → insert with `snapshot_version = 1`.
2. **Refresh:** owner-only, `expectedSnapshotVersion` + new review MAC + confirmation; transaction replaces `snapshot`, increments `snapshot_version`, appends a metadata entry to `snapshot_history`, bumps `revision`. **Superseded form data is not retained** (discovery D1: no history table); only counts and disclosure flags remain so the version list in the prototype can render "v2 · 28 Nov · 16 forms". Disclosure can be narrowed or widened.
3. **Existing proposals** keep `snapshot_version` and content untouched. The requester sees "Built on an earlier snapshot" and per-form status computed against the **current** snapshot ("No longer shared" when absent).
4. **Stale submission rejection:** create and edit carry `snapshotVersion`. If it differs from the current version the server returns `snapshot-stale` with `currentVersion` and writes nothing; the builder rebases (keeps slots, flags forms no longer shared, asks to confirm) and resubmits. An edit always rebases the proposal to the current version.
5. **Public and contributor reads** use only the current snapshot. Disclosure toggles apply to the snapshot at the moment it is created; there is no live recomputation.
6. **Prototype difference:** the prototype shows a proposal's form awakening status "as the contributor saw it" from the old snapshot. Under the retention rule that data no longer exists, so the reader shows the earlier-snapshot banner and current status only (§14 of the discovery document, difference X1).

## 6. Concurrency, revisions and idempotency (F4)

**Principle.** The identity of a retry is a durable **command receipt**, never a comparison with the mutable current row. Every mutating command carries a client-generated UUIDv7 `commandId`. In one transaction the service (1) inserts into `strategy_commands (owner_id, command_id)` with `request_hash = sha256(canonical command input)`, (2) applies the change, (3) stores a bounded `result` (the response the client needs: ids, revision, snapshot version, link generation; never tokens, never row content), and (4) bumps the per-owner receipt count. A unique violation on `(owner_id, command_id)` means a replay: if `request_hash` matches, the **stored original result is returned** whatever has happened to the row since; if it differs, `command-conflict` (409). The hash covers only the command input (operation, subject, expected revisions and payload), not the row.

Reuse of the repository pattern: this is `team_share_receipts` and `team_share_receipt_counts` (UUIDv7 command id whose embedded time derives expiry, a bounded per-owner inventory, pruning by the owner under RLS, quotas counted once).

| Case                                                             | Behavior                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create request, retry immediately                                | stored result returned (same `requestId`, `snapshotVersion: 1`, `revision: 1`)                                                                                                                                                                                  |
| Create retried after an edit, refresh, close or link replacement | the **original** result is returned (stale by design); the client's next read gives current state. No attempt to re-derive or re-compare against the row, so the token is not re-sent: the owner copies the current link through the normal "copy link" command |
| Create retried after the receipt expired                         | `request-exists` (409, no content) because `id` is a primary key; the client reads the request                                                                                                                                                                  |
| Same `commandId`, different input                                | `command-conflict`                                                                                                                                                                                                                                              |
| Refresh, replace link, extend, close, reopen, edit               | `expectedRevision` (plus `expectedSnapshotVersion` / `expectedLinkGeneration`) **and** a receipt; a replay after success returns the stored result; a new command with a stale expectation returns `revision-conflict` carrying the current revision            |
| Create proposal                                                  | UUIDv7 proposal `id` as primary key plus `commandId` receipt (owner = contributor account); replay after edits returns the original result                                                                                                                      |
| Withdraw, hide, restore, block, unblock, save marker, seen       | receipt as above, and additionally target-state idempotent; `seen` uses `GREATEST` and never regresses                                                                                                                                                          |

- **Bounded:** receipts live at most the provisional replay window (default 7 days, derived from the UUIDv7 timestamp as in Team Sharing; commands whose id time is outside the window are rejected `command-expired`), at most a provisional 256 retained per account, pruned oldest-first by the owner under RLS; `result` ≤ 2 KB checked by the database.
- **Quotas** are counted in the receipt transaction, so a replay never counts twice and a failed insert counts nothing.
- **Recovery:** receipts are excluded from backup and from the canonical digest and restore empty, exactly as `team_receipts` are today (v3 expected-differences list). A client retry across a restore therefore gets `request-exists` or the target-state-idempotent answer, never a duplicate.
- **Tests:** create → edit → refresh → replace link → retry create returns the original result and changes nothing; same id with different payload conflicts; retry after receipt expiry yields `request-exists`; 50 concurrent identical commands apply once; receipt inventory never exceeds the bound; quota counted once per command; a restore empties receipts without breaking requests.

## 7. Authorization, RLS and isolation

- Every protected call verifies the Neon Auth session fresh (`verifiedAccount`), takes the account lock used by Team Sharing, and sets `edenforge.user_id` for the transaction. The runtime role has no table privileges beyond column grants, so an application bug cannot read another account's rows.
- **Policies:** requester sees and mutates only rows with `owner_id = user`; a contributor reads only their own proposals (`contributor_id = user`) and writes only through narrow `SECURITY DEFINER` functions that also check request state, expiry, blocks, quotas and `snapshotVersion`. Requesters read proposals of their requests through a policy joining `strategy_requests.owner_id`.
- **Visibility rules enforced in the database, not the UI:** proposals never leave the requester/author pair; the token grants read of the request and the right to propose only; hidden and blocked states hide a proposal from the requester but not from its author; the author's status is derived (`Active`, `Not shown`, `Request closed`, `Request expired`, `Withdrawn`, `Request unavailable`) and **never distinguishes hide from block**.
- Cross-account tests (isolation matrix): guest, requester A, requester B, contributor, anonymous, and a deleted account, over every table and function; a read of another account's request by id returns nothing.

## 8. Abuse prevention, quotas, deletion and moderation

- **Durable quotas** in the database (§3): per-owner open 5 / retained 30; per request 40 active, per contributor 3 active; per-account daily write budget (`strategy_write_budget`, provisional 10 request writes and 20 proposal writes). Failed validation after authentication counts toward the budget. The instance-local `allowLookup` limiter remains only a supplementary layer.
- **Platform layer:** Vercel firewall rate-limit rule for `/api/strategy-requests/**`, optional BotID on submit (configuration, in P10).
- **Moderation:** hide/restore (per proposal), block/unblock (per request and **per contributor identity**, i.e. account id, never alias). A block hides every proposal of that identity on that request, prevents create and edit with the generic `not-accepting`, does not alter proposal rows, and unblock restores visibility. Handles (`Contributor n`) are stable per request and are what the requester sees next to the current alias and up to three previous aliases. Operator takedown command (close or delete a request by id) in P10.
- **Account deletion.** Both purge implementations (`account-lifecycle.ts`, `team-sharing/purge.ts`) get the new tables in their explicit lists, in order: blocks, proposals (as contributor), contributor rows, command receipts and counts, budget rows, then proposals, contributors and requests (as owner). Deleting a request writes its `strategy_request_deletions` tombstone in the same transaction. Purge, backup and restore treat these tables identically whether the flag is on or off (§12). The post-delete verification and the account-deletion integration test include them; a purge on a capability-3 database keeps refusing. Deleted requester → links unavailable immediately via the existing `account_deletions` check; saved copies in teams stay.

## 9. Recovery v4 (F2, F3)

The 2.0 protocol is an **exact cut**: backup and ledger are produced from the same isolated, permanently fenced clone, bound to its `source`, `endpoint` and `generation` and authenticated by AES-GCM and the HMAC-signed ledger; restore goes only into a new, empty, owner-controlled target and refuses to run over existing player data. v4 keeps all of that unchanged. It adds no history, no incremental replay and no "apply ledger after data": **the ledger authenticates what the cut contained, and restore verifies the backup against it; it never mutates data to match.**

### 9.1 What changes (files: `recovery.ts`, `sharing-recovery.ts`, `scripts/recovery.ts`, runbook)

- **Backup v4** adds `strategy_requests`, `strategy_request_contributors`, `strategy_proposals`, `strategy_request_blocks`, `strategy_request_deletions` and `strategy_write_budget` to the explicit inventory, with strict row schemas and invariant checks (handles, `next_handle`, proposals have contributors, `snapshot_history` ≤ 32). `strategy_commands` and `strategy_command_counts` are excluded and restore empty (same treatment as team receipts); the budget table restores as at the cut.
- **Canonical digest** covers the same set (stable key order, `canonicalJson`).
- **Fenced ledger v4** keeps every v3 field and adds an exact-cut inventory, all identifiers hashed as in v3, signed with label `edenforge-fenced-recovery-v4:`:
  - `activated: boolean`, the activation marker of §9.2;
  - `requests: [{id, linkGeneration, tokenDigest, status}]`: every request present at the cut with its link generation and token digest;
  - `deletedRequests: [digest]`: irreversible tombstones present at the cut;
  - `withdrawnProposals: [digest]`: withdrawn proposals present at the cut (content already wiped in the backup);
  - `moderation: [{proposal|contributor, request, state}]`: hidden proposals and blocks present at the cut.
- **Restore verification (reject, never repair):** the restored rows must equal the ledger inventory exactly. Any request in the backup that is in `deletedRequests`, any withdrawn proposal with non-tombstone content, any link generation or token digest that differs from the ledger, any hidden/blocked/closed state that differs, or any entity missing from either side aborts the restore and leaves the target empty and `restore-blocked` as in v3. Because verification compares the backup to its own authenticated cut, a modified backup cannot restore a revoked link or an un-withdrawn proposal.

### 9.2 Pre-activation and post-activation recovery (F2)

Define **activation** as a one-way operator command, `strategy-requests activate`, run once in the staged release after the migration and gates of §12 and immediately before the flag is first enabled in Production. It sets `strategy_requests_activated_at` on the control backing row (not reversible, not reset by restore; carried in v4 ledgers as `activated`).

| Artifact pair                                                            | Target (new, empty, migrated)                               | Result                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| v3 backup + v3 ledger                                                    | capability 4, not activated                                 | **Allowed.** Request tables restore empty; target stays not activated; written as a v4 control row. This is **pre-migration/pre-activation recovery**: no Strategy Requests data can exist in or be lost from such a cut |
| v3 pair                                                                  | target activated, or the source lineage is marked activated | **Refused** (`pre-activation artifact`). A pre-Strategy-Requests cut can never silently replace or empty Strategy Requests data                                                                                          |
| v4 pair cut before activation (`activated: false`, request tables empty) | any v4 target                                               | Allowed with the same rule as the v3 row (it contains no Strategy Requests data)                                                                                                                                         |
| v4 pair cut after activation (`activated: true`)                         | capability 4 target                                         | Allowed, verified per §9.1; the target becomes activated                                                                                                                                                                 |
| v4 pair                                                                  | capability 3 database or 2.0 runtime                        | Refused (fail closed)                                                                                                                                                                                                    |
| Mixed pair (v3 backup with v4 ledger or the reverse)                     | any                                                         | Refused (`version mismatch`)                                                                                                                                                                                             |

This is **post-activation recovery**: only the same-lineage v4 pair from a fenced clone, never an older cut. The v3 and v4 rules both inherit the existing source/generation/endpoint binding and the empty-target requirement.

### 9.3 Irreversible versus reversible state, stale artifacts (F3)

| State                                | Class                  | Representation at a cut                                                                                                                                                                                                                                                                  | Verification at restore                                                                                                         |
| ------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Request deleted                      | irreversible           | row absent; digest in `strategy_request_deletions` and `deletedRequests`                                                                                                                                                                                                                 | no matching request may exist in the backup                                                                                     |
| Proposal withdrawn                   | irreversible           | row with `state='withdrawn'` and tombstone content; digest in `withdrawnProposals`                                                                                                                                                                                                       | content must be the tombstone; videos empty                                                                                     |
| Link replaced                        | irreversible per token | only the current `token_digest` and `link_generation` exist; the previous digest is **not** stored                                                                                                                                                                                       | row digest and generation must equal the ledger entry; a token derived for another generation can never match the stored digest |
| Request closed / expired             | reversible             | `status` and `expires_at`                                                                                                                                                                                                                                                                | must equal the ledger entry                                                                                                     |
| Proposal hidden, contributor blocked | reversible             | `hidden`, block rows                                                                                                                                                                                                                                                                     | must equal the ledger `moderation` list                                                                                         |
| Replace digests                      | —                      | digests are one-way (SHA-256 of a keyring-derived token); they are **invalidated by replacement, not reconstructed**. After restore the owner re-copies the link by derivation from `(owner, request, link_generation, key_version)`, which yields exactly the stored generation's token | §9.4                                                                                                                            |

**Stale artifacts.** An exact-cut protocol cannot know about events after the cut, and v4 does not pretend to. Protection comes from the existing binding and operations: only the fenced pair of one clone restores, only into an empty target; the runbook names the latest checkpoint as the only restore input; and a deletion or revocation that happened after the cut is lost by definition of restoring that cut, as for Team Sharing today. Where an older cut is deliberately restored, the runbook requires the operator command `strategy-requests rotate-after-restore`, which increments `link_generation` for every open request and re-issues digests (owners re-copy), so no previously revoked link can come back; deletions and withdrawals after the cut are re-applied by the operator from the operations record or accepted as lost. No historical or incremental ledger is introduced.

### 9.4 Token recoverability proof (acceptance)

Create a request, copy its link, back up from a fenced clone, restore into a disposable branch (new control generation), assert `deriveRequestToken` for the restored row returns the same token and the digest resolves. Repeat after Replace link (old token does not resolve, new one re-derives), with a rotated keyring (old key retained) and with the old key missing (resolve works, re-copy refused, Replace link works).

## 10. Contextual Team Builder extraction

Reuse the pure pieces, not the editor: `operations.ts`, `formation.ts`, `picks.ts`, `roster.tsx` scope logic, `present.ts#ownershipFor`, `sidekicks.ts`. The editor/workspace stay untouched (they are bound to the Zustand library, Cloud revisions, receipts and Web Locks).

New: `src/features/strategy-requests/builder/` with a draft reducer (slots, selected slot, sidekicks, text, alias, guidance, videos), a `CollectionAvailability` adapter built from the snapshot (`awakened: null` → unknown; absent → "not shared as owned"), and the prototype layout: formation strip with a context bar, then roster, then explanation, alias, optional guidance, optional videos, sticky action bar. Draft persistence is `localStorage` keyed by request id and stores character ids and text only, never snapshot data, and is rebased on `snapshot-stale`.

## 11. YouTube, CSP and referrer policy

- Parser in §2.3; URLs are rebuilt from stored `id` and `start`; no autoplay, no other parameters; no server fetch of YouTube.
- **Click-to-load card** (prototype states: idle, loading, playing, unavailable; external link always present). The prototype's playing state is a labelled placeholder; production creates a sandboxed `youtube-nocookie.com` iframe only after the click.
- **CSP:** introduced first on `/r`, `/requests` and the proposal views as `Content-Security-Policy-Report-Only` in Preview, then enforced: `default-src 'self'`, `frame-src https://www.youtube-nocookie.com`, plus whatever Next.js and the current pages need (to be measured, not guessed). This is the project's first CSP; it ships behind the same flag and is not applied to existing routes until validated.
- **Referrer policy (S2, resolved):** the player iframe must carry `referrerpolicy="origin"`; without it YouTube refuses playback (Error 153) under the share-page `no-referrer`. The document-level policy is unchanged. Decision record and P6 acceptance requirements: §22; evidence: `docs/strategy-requests-s2-youtube-findings.md`.

## 12. Compatibility, feature flags and staged deployment (F1)

Rejecting capability 4 is **fail-closed**, not **availability**: after migration `0013`, the shipped 2.0 runtime refuses every read and write, so it cannot serve Collection, Cloud Team Builder or Team Sharing. It is therefore not a rollback target once capability 4 exists. The staged approach below puts a **capability-4-compatible bridge runtime** in Production before the schema changes.

**Builds.**

- **R2.0**: the shipped runtime (asserts capability 3).
- **RB, the bridge runtime** (increment P2a): accepts capability **3 and 4**; Strategy Requests code, routes and UI absent or inert; includes the capability-aware write guard, purge lists and verification for the new tables, and the recovery v4 tooling (so deletion and backup stay correct even while the feature is off).
- **RC**: RB plus Strategy Requests routes and UI behind `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT` (absent in Production until gate 6).

**Schema states.** S3 = capability 3, no request tables. S4 = migration `0013` applied (capability 4), flag off, not activated. S4A = S4 plus activation (§9.2), request rows may exist.

**Order in Production** (staged CLI path, writers paused around schema and tooling steps): (1) release RB onto S3 and soak; (2) pre-migration recovery checkpoint; (3) apply `0013` → S4, with RB as the rollback target; (4) release RC with the flag off; (5) rehearsals and gates; (6) `activate`, enable the flag (S4A); (7) post-release checkpoint. Rollback of a step never goes below RB once step 3 has run.

**Compatibility matrix** (✓ serves Collection, Cloud Team Builder and Team Sharing; ✗ refuses all; "fail-closed" = refuses without writing):

| Runtime      | S3                                          | S4 flag off                             | S4A flag on                                       | S4A flag off                   | Maintenance (fenced / restore-blocked / disabled)                         |
| ------------ | ------------------------------------------- | --------------------------------------- | ------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| R2.0         | ✓                                           | fail-closed ✗                           | fail-closed ✗                                     | fail-closed ✗                  | refuses, as today                                                         |
| RB           | ✓                                           | ✓                                       | ✓ for existing features; Strategy Requests absent | ✓                              | refuses reads and writes of all features; unchanged control-row semantics |
| RC, flag off | ✓ (feature absent)                          | ✓                                       | ✓ for existing features; requests hidden          | ✓; request rows left untouched | same                                                                      |
| RC, flag on  | n/a: refuses to enable without capability 4 | n/a: refuses to enable until activation | ✓ all                                             | n/a                            | feature routes also refuse                                                |

Rules: a runtime that does not know the capability fails closed without writing; the flag can never be turned on against S3 or an S4 that is not activated; turning the flag off immediately removes the feature but not its data; purge, backup and restore of RB and RC treat the request tables the same whether the flag is on or off.

**Maintenance compatibility:** tooling (`db:backup`, `db:ledger`/fence, `db:restore`, `db:purge-account`, `db:verify`) is versioned with the runtime; RB tooling reads v3 and v4 artifacts and writes the version of the database's capability; the old R2.0 tooling refuses a capability-4 database before reading.

**Gates before any Production enablement:** (1) the compatibility tests below pass for RB and RC; (2) recovery v4 clone rehearsal with recorded evidence, covering pre-activation and post-activation restores (§9.2); (3) rollback rehearsal RC → RB on S4 and S4A with the flag off; (4) keyring lost-variable and rotation drills; (5) backup-key second copy (pending from the 2.0 closure) and the keyring copy confirmed by the owner; (6) Collection sharing and a failed OAuth callback in the smoke, CSP enforced in Preview; (7) staged CLI release with writers paused and a post-release checkpoint; (8) **cut issuance bound to the authoritative active installation** (P10 release gate): every cut identity is issued exclusively against the live Production source, never against a clone, and the operator confirms before issuing that the installation being stamped is the active one. The supported workflow is issue, then clone, then back up and fence that clone. The database refuses an identity unless the source is open and the sequence moves forward, so a fenced copy can never take one, but an older clone that has not yet been fenced is still technically eligible; this gate closes that by procedure. Issuing against such a clone would spend a sequence on data that is not current, and an identity custody has issued cannot be withdrawn. Gates (1) to (7) above remain in force unchanged, together with the existing Production gates for custody verification, deployed release provenance, Managed Auth, RC compatibility, key custody and the staged recovery rehearsals.

**Acceptance tests (F1):** RB against S3 and S4 passes the existing Collection, Cloud Teams, Team Sharing, copy and account-deletion suites unchanged; R2.0 against S4 fails closed and writes nothing (extends `cloud-teams-rollback.integration.ts`); RB against S4A with request rows present serves existing features, ignores request rows, and its purge and backup still include them; RC flag off against S4A leaves request rows byte-identical; enabling the flag on S3 or non-activated S4 is refused; a rollback RC → RB → RC preserves request data.

## 13. Design-to-code mapping

Reusable = exists and used as is; adapt = exists, needs changes; new = does not exist.

| Prototype screen / interaction                                | Reuse                                                                          | Adapt                                                      | New                                                                           | Route / data                               | Acceptance (besides the shared bar below)                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Requests nav item with unread badge                           | `app-shell.tsx`, `navigation.tsx`, `Badge`                                     | nav list (fifth item), `icon-paths.ts` (one approved path) | —                                                                             | `/api/strategy-requests/unread` (count)    | 5 items fit at 320 px; badge announced; no layout shift                                               |
| Requests workspace (My requests / My contributions)           | `SegmentedControl`, `InlineNotice`, `Badge`                                    | row pattern from `published-links.tsx`                     | `RequestRow`, `ContributionRow`, `StatusPill`                                 | `/requests`; list queries (TanStack Query) | open/closed/expired grouping, empty, signed-out gate, unread, long titles wrap                        |
| New request dialog + disclosure preview                       | `Dialog` (side panel ≥640, bottom sheet below), toggles, `share-sheet` pattern | shared-view preview of the Collection snapshot             | `DisclosurePreview` (full inspect view), `VideoAttachmentField`               | preview/confirm commands with review MAC   | toggles change preview; undisclosed = unknown; inspect lists every form; publish idempotent           |
| Link ready (copy, Share…)                                     | `copy` fallback pattern                                                        | —                                                          | —                                                                             | owner re-copy via derivation               | token only in the fragment; copy fallback message; no token in logs                                   |
| Request detail (requester)                                    | `Dialog`, `InlineNotice`                                                       | —                                                          | `ProposalRow`, `SnapshotCard` (version list), `BlockedContributors`           | `/requests?r=<id>`                         | refresh, replace, close/reopen/extend/delete confirm dialogs; filters All/New/Hidden                  |
| Public request page                                           | `/s` page structure, read-only tiles, `public-page.tsx`                        | status handling (closed/expired/unavailable)               | `PublicRequestView`                                                           | `/r#r=<token>` resolve POST                | five states; sticky action bar; guest sign-in then return to the same request (`copy-return` pattern) |
| Contextual builder (quick path)                               | `roster.tsx` scope, `ownershipFor`, `PortraitTile`, `picks`, `operations`      | roster fed by the snapshot                                 | `FormationStrip` (sticky, 6 slots + context bar), `DraftShell`                | draft in `localStorage`                    | formation and roster adjacent on 320–1280; replace, remove, clear; keyboard; 44 px targets            |
| Detailed strategy editor                                      | `Button`, fields                                                               | —                                                          | `PhaseEditor`, `StepEditor` (turn field, actor chips, Another Force, reorder) | envelope `guidance`                        | collapsed by default; same-turn step; reorder by buttons; empty steps dropped                         |
| Proposal reader + Combat guidance                             | `team-view.tsx` (formation), `InlineNotice`                                    | sidekick tiles                                             | `PhaseList` (collapsible, sticky header), `AnotherForceMarker`, `ActorChip`   | proposal read model                        | steps numbered independently of turn labels; Another Force prominent not loud; scannable on 320       |
| Video card (idle/loading/playing/unavailable) + external link | —                                                                              | —                                                          | `VideoCard`                                                                   | parsed refs                                | no network until Play; no autoplay; external link always; focus order                                 |
| Save to my teams                                              | `copy-dialog.tsx`, `copyPublicTeam`, `cloud-copy.tsx`                          | origin digest = proposal id + revision                     | —                                                                             | copy + `requester_saved_*` marker command  | independent copy; dialog states guidance and videos stay with the proposal; idempotent retry          |
| Hide / restore / block / unblock, withdraw, edit              | `Dialog`                                                                       | —                                                          | —                                                                             | moderation and contributor commands        | statuses never reveal hide vs block; block follows account identity                                   |
| Sign-in gate                                                  | existing auth routes, `copy-return`                                            | —                                                          | —                                                                             | `/auth/complete`                           | no write without a session; prototype's simulated chooser is **not** implemented                      |

**Shared acceptance bar** for every UI increment: EdenForge Design System tokens only (`docs/design-system.md`); light and dark; 320, 390, 820, 1280 widths with no horizontal overflow; interactive targets ≥44 px; dialogs inert behind, focus contained and restored; `prefers-reduced-motion` honored; plain-text rendering; console and network clean in the Playwright pass (CLAUDE.md procedure); side-by-side comparison with the prototype at identical viewport and theme with differences corrected or recorded.

Not implemented from the prototype: the demonstration role selector, simulated sign-in, "Expire this request", "Reset demo", embeds-allowed switch, the "Prototype shortcut" panels and the control bar. They exist only to demonstrate the mock.

## 14. Implementation increments

Each increment is a small PR, independently verifiable, dark behind the flag, and ends with lint, typecheck, focused tests and a production build. Evidence for independent review is a PR comment with command output, the Playwright report where UI changes, and for P2/P3 the recovery rehearsal record.

**S1 (parallel spike, no code merge): measurements.** Collect real byte sizes (snapshot from a ~330-form collection, envelope with 6 phases/40 steps/3 videos), p95 resolve and write latency on a Preview Neon branch, and the first-rehearsal request counts. Output: a short note that updates the provisional limits (M1–M5). **S2 spike: YouTube embed referrer and CSP** in a synthetic Preview page (Chromium, Firefox, Safari). Output: policy decision and evidence. S2 gates P6 only.

| #   | Increment                                  | Scope (exclusions)                                                                                                                                                                                                                                                   | Depends on | Files / contracts                                                                                                                            | Acceptance and tests                                                                                                                                                                   |
| --- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Domain contracts and parser                | §2 schemas, limits as named constants, `parseYouTubeReference`, snapshot projection and per-form status derivation, error-code catalog. No DB, no UI.                                                                                                                | —          | `src/features/strategy-requests/{schema,limits,video,snapshot,status}.ts`, tests                                                             | strictness, size and Unicode bounds, forward-compatible envelope, every parser accept/reject case, unknown≠false, ordered steps vs turn labels                                         |
| P2a | **Bridge runtime and recovery v4 tooling** | Capability constant accepting 3 and 4, capability-aware write guard, purge lists and verification for the new tables, recovery v4 code (§9) incl. activation marker and cross-version rules, compatibility tests (§12). No migration file applied, no routes, no UI. | —          | `src/server/db/{schema,recovery,sharing-recovery,account-lifecycle}.ts`, `src/server/team-sharing/{service,purge}.ts`, `scripts/recovery.ts` | RB × S3/S4 matrix, R2.0 × S4 fail-closed, v3/v4 restore rules, ledger verification refuses tampered or mismatched state, existing suites unchanged                                     |
| P2b | **Schema `0013` and token proof**          | Migration `0013` (§3, trigger of §3.1, contributor enrollment of §3.2, receipts of §6, capability 4), `strategy-requests/crypto.ts`, `activate` and `rotate-after-restore` commands, rehearsal record. No API, no UI.                                                | P2a        | `drizzle/0013_*.sql`, `src/server/strategy-requests/{crypto,purge}.ts`, `scripts/`                                                           | token recoverability (§9.4); F4–F6 acceptance tests; RLS matrix; purge verification; `db:verify`, `test:db`, `test:deletion`, `test:recovery`; clone rehearsal of both restore classes |
| P3  | Requester service and API                  | create, preview+confirm, refresh, close, reopen, extend, replace link, delete, list, unread count; owner quotas; resolver endpoint; `/r` headers. Flag off.                                                                                                          | P1, P2     | `src/server/strategy-requests/{service,http}.ts`, `src/app/api/strategy-requests/**`, `next.config.ts`                                       | authorization and isolation matrix, quotas, idempotency and replay, stale-refresh conflicts, link replacement, generic unavailable parity, no-store headers                            |
| P4  | Contributor service and API                | create/edit/withdraw proposal, my-contributions read model, hide/restore/block/unblock, requester proposal reads, save marker, seen; budgets; `snapshot-stale`; `proposal-conflict`.                                                                                 | P3         | same server dir, `src/app/api/strategy-requests/**`                                                                                          | per-contributor and per-request caps under concurrency, block by identity, derived statuses never leak hide/block, closed-during-edit, duplicate submission, account deletion          |
| P5  | Requester UI                               | nav item, `/requests` workspace, new-request dialog with full snapshot inspect, link ready, request detail, snapshot/refresh/replace/close dialogs. No public page.                                                                                                  | P3         | `src/features/strategy-requests/*`, `src/app/(codex)/requests/**`, `app-shell.tsx`, `icon-paths.ts`                                          | shared UI bar; storage isolation guest vs account; every dialog focus-contained; 320 nav fit                                                                                           |
| P6  | Public page and VideoCard                  | `/r` with all states, resolve client, guest return flow, `VideoCard`, CSP report-only then enforced per S2 (§22).                                                                                                                                                    | P3, S2     | `src/app/r/page.tsx`, `public-request-view.tsx`, `video-card.tsx`, `next.config.ts`                                                          | five public states, no characters on closed/expired, no network before Play (request log), external link, sandboxed iframe attributes, CSP violations none; all of §22.2               |
| P7  | Contextual builder (quick path)            | draft reducer, `FormationStrip`, roster scope, sidekicks, alias, explanation, send/edit, My contributions, stale rebase. Guidance editor excluded.                                                                                                                   | P4, P6     | `src/features/strategy-requests/builder/**`                                                                                                  | prototype journey 2–4 end to end in Playwright; replace/remove/clear; stale rebase; keyboard; 320–1280                                                                                 |
| P8  | Detailed strategy editor and reader        | `PhaseEditor`, `StepEditor`, `PhaseList`, `AnotherForceMarker`, same-turn steps, reorder, expand/collapse; request and proposal video editing.                                                                                                                       | P7         | `src/features/strategy-requests/guidance/**`                                                                                                 | ordered steps independent of turns, several actors, empty-step dropping, sticky phase header, long-strategy scan on 320, edit preserves all content                                    |
| P9  | Requester review and save                  | proposal review, unread, hide/restore, block/unblock, Save to my teams with idempotent copy and saved marker, withdraw and edit effects on both sides, closed/expired semantics end to end.                                                                          | P4, P5, P8 | `src/features/strategy-requests/review/**`, `cloud-copy` adapter                                                                             | copy retry and tombstone behavior, unread arithmetic incl. edited-after-seen, statuses on both sides across close/reopen/expire/extend/replace                                         |
| P10 | Hardening and release                      | firewall rule, optional BotID, takedown command, accessibility pass, runbook section, Preview rehearsal with synthetic accounts, gates of §12, staged release, post-release checkpoint.                                                                              | all        | runbook, `scripts/`, Vercel config                                                                                                           | the §12 gates with recorded evidence                                                                                                                                                   |

Order of risk validation: P2a then P2b first (compatibility, recovery, token recoverability), with P1 in parallel (disjoint files), then S2 before P6. P3 onward depend on P2b; **no Production migration before P2a is released** (§12).

## 15. Provisional limits and how they get measured

Named constants with tests; byte ceilings that are database checks require a migration to change, so they start generous. M1 snapshot bytes by catalog size; M2 envelope bytes at the maximum shape; M3 p95 resolve/create/edit latency; M4 request and proposal counts in the first rehearsal; M5 per-account write behavior. Current placeholders: title 120, description 2000, constraints 8×120, videos 3, note 200, phases 6, steps 20 per phase and 40 total, alias 40, explanation 4000, proposal JSON 48 KB, snapshot 512 KB, open 5 / retained 30 per owner, 40 active per request, 3 active per contributor per request, expiry 7/30/90, write budget 10 request and 20 proposal per day.

**Measured in S1a (database-independent half of M1 and M2).** M1 and M2 are answered in `docs/strategy-requests-s1a-measurements.md`: the proposal JSON figure above is superseded by the decision record in §21 (49,152 → 98,304 application bytes, 131,072 recommended for storage, provisional); the snapshot ceilings, phase, step, video and text limits are confirmed unchanged. M3, M4 and M5 remain open and are S1b, after P2 is integrated.

## 16. Open items

**Approved:** the visual design (Alejandro) and the product defaults X1 (no historical awakening view for earlier snapshots), X2 (requester sees up to three previous aliases of one contributor identity), X3 (server-side "saved" marker independent of the saved team's existence).

**Owner-dependent, before Production only:** the second independent copy of the backup key (`backup-key.ps1 reveal`), pending since the 2.0 closure; the password-manager copy of the token keyring and the two drills.

**S2 closed as a feasibility spike (§22).** Remaining Production acceptance gates for the video player (real Safari and mobile playback, screen readers, navigation-away cleanup, HTTPS unavailable-video behavior) are P6 acceptance items, not product decisions.

**Provisional values introduced by this revision, to be measured (not product decisions):** receipt replay window (7 days) and retention (256 per account), the 1-minute clock tolerance of the expiry trigger.

**Open and owned by Codex, before P2b merges (§21):** reconciling the application, database and recovery limits for the proposal payload, and narrowing the permitted control characters in proposal text. Neither is a product decision; both are coordinated changes the S1a PR deliberately did not make.

No other product decision is open.

## 17. Recommended first Codex task

P2a, then P2b, as two separate PRs from `docs/strategy-requests-codex-task-p2.md`. P2a makes the runtime and recovery tooling capability-4-compatible **before** any schema change, so a rollback target always exists; P2b then proves the schema and token recoverability. Neither adds an API or UI.

## 18. Resolution matrix for the review of 0c6bbbd

| Finding                   | Resolution                                                                                                                                                                                                                                                                                                                                      | Where        | Acceptance                                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1 Operational rollback   | Fail-closed distinguished from availability. Bridge runtime RB (capabilities 3 and 4, feature off) ships before migration `0013`; R2.0 stops being a rollback target after the migration; runtime × schema × maintenance matrix                                                                                                                 | §12, §14 P2a | RB × S3/S4/S4A suites, R2.0 × S4 fail-closed, RC flag off leaves request rows untouched, rollback RC → RB → RC                                     |
| F2 Cross-version recovery | v3 pair restores only into a capability-4 target that is **not activated**; one-way activation marker; v3 pair refused afterwards; mixed pairs refused; pre-activation vs post-activation recovery defined                                                                                                                                      | §9.2         | restore decision table tests incl. refusal after activation, empty target, fencing and signature unchanged                                         |
| F3 Ledger semantics       | Ledger authenticates an exact-cut inventory and restore **verifies, never repairs**; deletion tombstones (irreversible), withdrawn tombstones (irreversible), link generation and digest (invalidated by replacement), reversible closure/hide/block listed as state; `rotate-after-restore` for deliberate older cuts; no historical semantics | §9.1, §9.3   | tampered or mismatched inventory aborts restore with an empty target; deleted, withdrawn, replaced, closed, hidden and blocked cases each verified |
| F4 Idempotency            | Durable bounded command receipts (`strategy_commands` and counts) modeled on `team_share_receipts`; stored original result replayed regardless of later row changes; hash over command input only                                                                                                                                               | §3, §6       | create → edit → refresh → replace → retry; conflict on different input; expiry; concurrency; quota once; receipts excluded from recovery           |
| F5 Contributor handles    | Per-request contributor identity table with `pk (request, contributor)`, `unique (request, handle)`, composite FKs from proposals and blocks, allocation under the request row lock in a `SECURITY DEFINER` function, monotonic `next_handle`                                                                                                   | §3, §3.2     | 20-way concurrency, stability across proposals, alias change, block, restore, no reuse after purge, `db:verify` invariants                         |
| F6 Expiry                 | Maximum 90 days of **future validity from the operation** for create, Extend and Reopen; no total-lifetime cap; DB trigger for the runtime role (not a CHECK); recovery role exempt                                                                                                                                                             | §3.1         | day-89 extension, 91-day refusal at the database, shorten refused, expired reopen requires a window, expired restore                               |

## 19. Additional P2 acceptance requirements (latest independent review)

These add to §3, §6, §9 and §12 and are required evidence for P2a/P2b.

1. **Activation provenance.** Activation is recorded as immutable provenance on the control backing row: `strategy_requests_activated_at`, the source id and generation at activation, and the release SHA; a trigger forbids clearing or editing it. It is carried in the signed v4 ledger, and every restore-time decision of §9.2 reads the **signed ledger value and the target's recorded provenance**, never an operator flag or file name. Tests: a v3 pair cannot be relabeled as pre-activation; a v4 ledger with a modified `activated` fails signature verification; a restore cannot clear activation on the target; a pre-activation v4 pair is refused by an activated target.
2. **Older-cut token rotation.** `strategy-requests rotate-after-restore` is mandatory when the restored cut is not the latest recorded checkpoint, and must complete before any writer or the flag is enabled on the target. It increments `link_generation` of every request and replaces every `token_digest`. Tests: a token from the older cut (including one for a link that was replaced after the cut) no longer resolves; the owner's re-copy derives the new generation's token and it resolves; closed requests stay closed and deleted ones stay absent; the command is refused when capability is 3 and is idempotent when re-run.
3. **Command replay across restoration.** Receipts restore empty (§9.1). Tests: replaying a pre-restore create returns `request-exists` without content, never a duplicate; replaying pre-restore proposal create and target-state commands (withdraw, hide, block, seen) is safe and idempotent; the per-account receipt counts and quota counters are consistent after restore; a command whose id time falls outside the replay window is `command-expired`.
4. **Functional rollback.** Rollback is proven by **serving**, not by refusing: against S4 and S4A (with request rows present) the RB runtime executes the Collection, Cloud Team Builder and Team Sharing suites end to end, including create, resolve, revoke, copy and account purge, and RC → RB → RC preserves request data. Fail-closed of R2.0 against S4 is tested separately and is not accepted as rollback evidence.
5. **SECURITY DEFINER expiry enforcement.** See §3.1: the 90-day future-validity bound, no shortening and the expired-reopen window rule are verified through the `SECURITY DEFINER` command functions and by direct statements as the owner role outside the recovery context; recovery restore of expired rows remains allowed.

## 20. Development versus Production sequencing

**Development and tests.** P2a and P2b may be developed, stacked and tested together in Development without deploying P2a first: one branch or stacked PRs may carry both, the migration may be applied to disposable Neon branches and local databases, and the full compatibility matrix of §12 is run there against synthetic data.

**Production.** The ordering of §12 is unchanged and mandatory: the bridge runtime RB (P2a) is deployed to Production and soaked **before** migration `0013` (P2b) is applied to the Production database. Merging P2b to `main` does not apply it; the migration reaches Production only through the staged CLI path after RB is live and the gates pass.

## 21. S1a decision record (D-S1a-1): proposal envelope ceiling

Status: **the application ceiling is decided; the storage ceiling is provisional and must be verified by P2.** Evidence: `docs/strategy-requests-s1a-measurements.md` with raw results under `docs/measurements/strategy-requests-s1a/` (S1a, reviewed at `8c81404`). This record supersedes the "proposal JSON 48 KB" placeholder in §15; every other limit in §15 stands.

**Decision.** Raise the application proposal-envelope ceiling from **49,152 to 98,304 bytes** of compact JSON UTF-8 (`limits.proposalBytes`). **All product-visible field limits are unchanged**: title 120, description 2000, constraints 8×120, explanation 4000, phases 6, steps 20 per phase and 40 total, step text 400, phase title 60, videos 3, note 200.

**Why.** The field limits count UTF-16 code units; the payload check counts the UTF-8 bytes of the serialized JSON. The per-field limits allow 28,400 code units in one envelope, so the same valid shape measures very differently by language and escaping. Measured on the merged P1 schema (`pnpm measure:ceiling`):

| Maximum shape (6 phases, 40 steps, every field saturated) | Compact bytes | ≤ 49,152 | ≤ 98,304 |
| --------------------------------------------------------- | ------------- | -------- | -------- |
| Latin / non-repeating English                             | 31,866        | yes      | yes      |
| Spanish with accents                                      | 34,277        | yes      | yes      |
| Mixed Japanese, Spanish, emoji                            | 43,775        | yes      | yes      |
| Quotes, backslashes, newlines and CJK mixed               | 48,528        | yes      | yes      |
| Emoji only                                                | 60,266        | **no**   | yes      |
| Quotation marks only                                      | 60,266        | **no**   | yes      |
| Backslashes only                                          | 60,266        | **no**   | yes      |
| Japanese only                                             | 88,666        | **no**   | yes      |
| Permitted C0 control characters only                      | 173,866       | **no**   | **no**   |

98,304 covers every natural-language and escaping case with 9,638 bytes of headroom, and no natural-language payload can reach it. Realistic contributions are far below it: a quick recommendation is 581 bytes, a typical contribution 5,163, a detailed six-phase strategy 10,635.

**Three sizes that must not be confused.**

1. **Compact JSON UTF-8 bytes** — what `checkPayload` measures today. The 98,304 ceiling is in these.
2. **PostgreSQL `jsonb` text** — what `octet_length(column::text)` or a text-based CHECK would measure. `jsonb_out` writes `": "` and `", "` separators, so it is larger. The overhead is bounded by the _structure_ the schema allows, not by payload size: **at most 627 bytes** for the richest envelope (modelled, and constant across every maximum shape measured).
3. **Stored `jsonb` binary** — what `pg_column_size` measures. Strings are stored decoded, so escape-heavy payloads _shrink_: the control-character maximum estimates at 0.20× its JSON text, while a minimal-text maximal-structure envelope estimates at 1.93×.

Sizes 2 and 3 are **models computed without a database** and must be confirmed in P2 against a real server before any column check depends on them.

**Recommended storage ceiling: 131,072 bytes, provisional.** The worst `jsonb` text representation of a payload at the application ceiling is 98,304 + 627 = **98,931 bytes**, leaving 32,141 bytes of headroom. P2 must confirm the separator and key-ordering behaviour, measure `pg_column_size` and TOAST behaviour at the ceiling, and state in the migration which of the three sizes the check measures.

**Residual risk: permitted control characters.** P1 accepts every C0 control character except NUL in proposal text (33 of the 34 code points tested). `U+0001` serializes as the six-byte escape `\u0001`, so the maximum shape reaches 173,866 bytes — above both the application ceiling and the proposed storage ceiling. This is not natural-language input; it is a stuffing vector. Two coherent responses:

- **(a) Recommended.** Narrow `hasInvalidText`/`text()` to reject C0 control characters other than tab and newline. The worst case then becomes the all-Japanese 88,666 bytes and both ceilings hold with headroom. This is a **coordinated P1 change owned by Codex**; it was deliberately not made in the S1a PR.
- **(b)** Accept `payload-too-large` as the only defence, and make it a reachable, explained state in the editor.

**Reconciliation required before P2b merges.** The following must agree, and each must state which of the three sizes it measures: `limits.proposalBytes` in the application; the `0013` column check for the proposal payload; the request-payload check, which currently reuses `limits.snapshotBytes` and should get its own clearly non-binding constant; any API request-body limit; and the recovery and ledger assumptions about maximum row size in §9. A mismatch means a payload the application accepts can be refused by the database or by restore, which is a fail-closed path rather than a validation error.

**Also recorded from S1a.**

- **Indexed snapshot lookup (P5/P7).** `formAvailability` scans `snapshot.forms` linearly: about 8 µs for the last form of a 2,500-form snapshot and 20 µs for a whole six-slot team, but about 20 ms for a view that calls it once per catalog row. Any list or picker view must build a `Map` from `snapshot.forms` once and look up by id.
- **Limits left unchanged**, with evidence: `snapshotBytes` 512,000 (unreachable; the largest schema-valid snapshot is 335,081 bytes), `snapshotForms` 2,500 (binds only at 7.5× the current catalog), phases, steps and videos (the richest realistic strategy is 22 % of the envelope limit), and every text length limit.
- **Deferred to S1b**, after P2 is integrated: database read and write latency, concurrent proposal submission, request resolution latency, receipt and quota overhead, storage growth, lock contention, and account deletion and recovery cost. The protocol is §6 of the S1a note.

## 22. S2 decision record (D-S2-1): YouTube embedding

**Status:** accepted as a feasibility spike by independent review of PR #27 at `826cea95b75022bfaf7cf6d62a1600dcc16504dd`; **not** accepted as a Production release. PR #27 stays an unmerged historical experiment. Findings: `docs/strategy-requests-s2-youtube-findings.md`.

### 22.1 Approved P6 direction

- Click-to-load `youtube-nocookie.com` player; the iframe exists only after the user chooses Play.
- Per-iframe `referrerpolicy="origin"`; the document-level `Referrer-Policy: no-referrer` stays unchanged.
- `sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"` and `allow="fullscreen"` (nothing else).
- No autoplay, no thumbnails, no `preconnect`, `dns-prefetch` or `preload` hints to YouTube or Google hosts.
- An always-visible external fallback link (`target="_blank" rel="noopener noreferrer"`, URL rebuilt from the stored `id` and `start`), because the page cannot detect embed failure.
- Explicit disclosure on the Play card that playing contacts YouTube and Google and shares the EdenForge origin (not the path, query or fragment).
- The iframe is removed on close **and** on component unmount.
- Route-scoped CSP: `frame-src https://www.youtube-nocookie.com` only on routes that render players, first `Content-Security-Policy-Report-Only`, then enforced. No global CSP redesign and no nonce infrastructure unless P6 demonstrates it is necessary.

### 22.2 P6 acceptance requirements

1. **Network:** a browser request log shows zero requests to any non-EdenForge host before Play, no thumbnail request, and no automatic playback. No capability token, account id or collection data in any request.
2. **Lifecycle:** the iframe is gone after Close, on unmount, and on **navigation away** (route change and tab close/back), and no new YouTube traffic follows beyond the iframe's own unload flush. Navigation-away cleanup was not measured in S2.
3. **Error 153 regression coverage:** an automated test fails if the player iframe is rendered without `referrerpolicy="origin"` or if the document policy is weakened.
4. **Attribute test:** the exact `sandbox`, `allow`, `loading` and `src` of the rendered iframe are asserted; no extra query parameters.
5. **Unavailable behavior on HTTPS:** a genuinely embedding-disabled video and a nonexistent id are exercised on an HTTPS Preview origin (localhost results are not valid evidence for availability). The external link and the unavailable copy are verified. S2 found no embedding-disabled video and only verified the nonexistent-id case on HTTPS.
6. **Real browsers and devices:** playback, timestamp and fullscreen verified in **real Safari (macOS and iOS)** and on real Android and iOS devices. **WebKit playback is recorded as unverified**: the Playwright WebKit build used in S2 loaded the player but never started media, and it is not Safari.
7. **Accessibility:** screen-reader pass (VoiceOver, TalkBack and NVDA at minimum) of the Play card, player, Close and external link; keyboard order and focus return to Play; 44 px targets; 320 and 390 px.
8. **CSP:** report-only first with zero unexpected violations on the real routes, then enforced; verify no weakening of the existing `/s` and `/t` headers.
9. **Parser correction (P6 work):** accept `https://www.youtube-nocookie.com/embed/<id>` in `parseYouTubeReference` while preserving the strict allowlist: only the hosts already accepted plus exactly `www.youtube-nocookie.com`, only the `/embed/<id>` path for it, 11-character id, no port, userinfo, look-alike hosts, other embed hosts or HTML. `music.youtube.com` stays rejected. This is a P6 change with its own tests; **P1 and P2 files are not modified by this record.**
10. **Unmeasured in S2 and to record before Production:** consent screens in the EU, ad blockers and strict tracking protection, simultaneous players, an autoplay variant (not adopted), PiP and DRM.

### 22.3 Evidence and preservation

The experiment branch and its evidence JSON are preserved on the remote and are referenced by commit above. The experimental route, `next.config.ts` edits and laboratory implementation are intentionally absent from `main`. The temporary Preview shareable link created for S2 is no longer needed; it expires on its own and no project-wide authentication setting was changed.
