# Strategy Requests (EdenForge 2.1) — technical plan

Status: planning. Authorizes no application code, migration or Production change. Product contracts and decisions D1–D16 are in `docs/strategy-requests-discovery.md` (reconciled with the design baseline in §14 of that document). **Every numeric limit here is provisional until measured** (§15, M1–M5).

Baseline for this plan: `main` at `6b063ef` plus the Team Sharing copy work on `feat/team-sharing-copy` (`23aaf86`), which is already in the repository this plan was written against. The 2.0 audit is not reopened; this plan reuses its evidence (recovery v3, fenced ledger, purge, resolver, staged release).

## 0. Design baseline (frozen)

The refined Claude Design prototype is the visual and interaction reference. It is not production code and its mock behavior is not a security or persistence contract. Pending: Alejandro's final visual confirmation.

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

`request-unavailable` (missing, expired-beyond-grace, replaced token, deleted, fenced; identical response), `request-closed`, `snapshot-stale` (409, carries `currentVersion`), `proposal-conflict` (409, carries `currentRevision`), `quota-exceeded`, `limit-reached`, `not-accepting` (blocked or other per-contributor refusal; deliberately generic), `invalid-input`, `payload-too-large`, `video-invalid`.

## 3. Database schema (migration `0013`, increment P2)

All tables in schema `edenforge`, RLS enabled and forced, `recovery_owner` policy for the migration owner (pattern of `0010`), account scoping by `current_setting('edenforge.user_id', true)`, column-level `GRANT` to `edenforge_runtime`, each policy also requiring the `cloud_team_control` state check used by Team Sharing.

```
strategy_requests
  id uuid pk                              -- client-generated UUIDv7
  owner_id text not null
  title text, description text, constraints jsonb, videos jsonb      -- size/type checks only
  status text check in ('open','closed')                             -- 'expired' is derived: open and expires_at <= now
  created_at, updated_at, closed_at, expires_at timestamptz not null  -- expires_at <= created_at + 90 days at write time
  link_generation int not null default 1, key_version int not null    -- token derivation inputs (§4)
  token_digest text not null unique
  snapshot jsonb not null             -- CURRENT snapshot only, ≤ 512 KB
  snapshot_version int not null, snapshot_refreshed_at timestamptz not null
  snapshot_history jsonb not null     -- metadata only: [{version, at, forms, disclosure}] ≤ 32 entries; no form data
  revision int not null               -- optimistic concurrency
  next_handle int not null default 1  -- allocator for "Contributor n"

strategy_proposals
  id uuid pk (client-generated UUIDv7), request_id fk on delete cascade, contributor_id text not null
  handle int not null                 -- stable per (request, contributor), allocated once
  alias text (≤40), alias_previous jsonb  -- ≤ 3 previous aliases, requester-visible, for moderation
  content jsonb                       -- Envelope; replaced by a tombstone object when withdrawn
  snapshot_version int not null, revision int not null
  state text check in ('active','withdrawn'); hidden boolean not null default false
  requester_seen_revision int not null default 0       -- unread = revision > requester_seen_revision
  requester_saved_at timestamptz, requester_saved_revision int
  last_command_id uuid, last_command_hash text         -- idempotency for edits (§6)
  created_at, updated_at

strategy_request_blocks (request_id fk cascade, contributor_id text, created_at, pk (request_id, contributor_id))

strategy_write_budget (owner_id text, day date, kind text check in ('request','proposal'), count int, pk (owner_id, day, kind))
```

- **Constraints:** `unique (request_id, contributor_id, handle)`; partial index for the active-per-contributor cap (a trigger or `SERIALIZABLE`-safe `INSERT … WHERE` guard enforces ≤3 active per contributor per request and ≤40 per request, locking the request row `FOR UPDATE`); open-per-owner cap (5) and retained cap (30) enforced the same way under an advisory lock per owner (the pattern used by purge).
- **Indexes:** `strategy_requests (owner_id, created_at desc)`, unique `token_digest`, `strategy_proposals (request_id, state, hidden)`, `strategy_proposals (contributor_id, updated_at desc)`, `strategy_request_blocks (contributor_id)`. Unread count uses `(request_id) where state='active' and not hidden and revision > requester_seen_revision`.
- **Resolver:** `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, `STABLE STRICT`, `resolve_strategy_request(token_digest)`, checks `account_deletions`, the cloud control row and expiry; returns the full payload only when effectively open, the minimal `{title, status}` for closed or expired (D6), and nothing for anything else. Anonymous callers never read tables directly.
- **Withdrawal** sets `state='withdrawn'`, replaces `content` with a tombstone and clears videos and alias history; the row stays so the per-contributor accounting, the ledger and restores are deterministic. A retention purge of old tombstones is an operator command, not a release requirement.
- **Capability.** `cloud_team_control_backing` has `CHECK (schema_capability = 3)` and `CHECK (recovery_capability = 3)`, with guards in `0010`, `0012`, the sharing service and purge that all assert `3`. Migration `0013` raises both to `4` in one guarded transaction (same eligibility checks as `0012`), and a single exported constant replaces the literal `3` in code. The runtime refuses a capability it does not know, so the previous release still fails closed against a v4 database; the rollback story is §9.4.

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

## 6. Concurrency, revisions and idempotency

| Operation                                    | Identity / guard                                                                                    | Replay behavior                                                                 |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Create request                               | client UUIDv7 `id`; request body hash stored implicitly by exact match on `id`                      | same id + same canonical body → original result; same id + different body → 409 |
| Refresh, replace link, extend, close, reopen | `expectedRevision` (and `expectedSnapshotVersion` / `expectedLinkGeneration` where relevant)        | repeating after success returns the new state (idempotent by target state)      |
| Create proposal                              | client UUIDv7 `id`, `snapshotVersion`                                                               | same id + same hash → original; different hash → `proposal-conflict`            |
| Edit proposal                                | `expectedRevision`, UUIDv7 `commandId`; `last_command_id` and `last_command_hash` stored on the row | same command id + hash → original; stale revision → `proposal-conflict`         |
| Withdraw, hide, restore, save marker, seen   | target-state idempotent; `seen` uses `GREATEST` so it never regresses                               | safe to repeat                                                                  |
| Block / unblock                              | upsert / delete of the block row                                                                    | safe to repeat                                                                  |

No receipt tables (discovery §7). Quota counters are incremented in the same transaction as the write, and a replay of a successful write does not count again.

## 7. Authorization, RLS and isolation

- Every protected call verifies the Neon Auth session fresh (`verifiedAccount`), takes the account lock used by Team Sharing, and sets `edenforge.user_id` for the transaction. The runtime role has no table privileges beyond column grants, so an application bug cannot read another account's rows.
- **Policies:** requester sees and mutates only rows with `owner_id = user`; a contributor reads only their own proposals (`contributor_id = user`) and writes only through narrow `SECURITY DEFINER` functions that also check request state, expiry, blocks, quotas and `snapshotVersion`. Requesters read proposals of their requests through a policy joining `strategy_requests.owner_id`.
- **Visibility rules enforced in the database, not the UI:** proposals never leave the requester/author pair; the token grants read of the request and the right to propose only; hidden and blocked states hide a proposal from the requester but not from its author; the author's status is derived (`Active`, `Not shown`, `Request closed`, `Request expired`, `Withdrawn`, `Request unavailable`) and **never distinguishes hide from block**.
- Cross-account tests (isolation matrix): guest, requester A, requester B, contributor, anonymous, and a deleted account, over every table and function; a read of another account's request by id returns nothing.

## 8. Abuse prevention, quotas, deletion and moderation

- **Durable quotas** in the database (§3): per-owner open 5 / retained 30; per request 40 active, per contributor 3 active; per-account daily write budget (`strategy_write_budget`, provisional 10 request writes and 20 proposal writes). Failed validation after authentication counts toward the budget. The instance-local `allowLookup` limiter remains only a supplementary layer.
- **Platform layer:** Vercel firewall rate-limit rule for `/api/strategy-requests/**`, optional BotID on submit (configuration, in P10).
- **Moderation:** hide/restore (per proposal), block/unblock (per request and **per contributor identity**, i.e. account id, never alias). A block hides every proposal of that identity on that request, prevents create and edit with the generic `not-accepting`, does not alter proposal rows, and unblock restores visibility. Handles (`Contributor n`) are stable per request and are what the requester sees next to the current alias and up to three previous aliases. Operator takedown command (close or delete a request by id) in P10.
- **Account deletion.** Both purge implementations (`account-lifecycle.ts`, `team-sharing/purge.ts`) get the new tables in their explicit lists, in order: blocks, proposals (as contributor), proposals and requests (as owner), budget rows. The post-delete verification and the account-deletion integration test include them; a purge on a capability-3 database keeps refusing. Deleted requester → links unavailable immediately via the existing `account_deletions` check; saved copies in teams stay.

## 9. Recovery v4

Recovery is the highest-risk assumption and is built **before** any API or UI (P2).

### 9.1 What changes (files: `recovery.ts`, `sharing-recovery.ts`, `scripts/recovery.ts`, runbook)

- **Backup v4** adds the four tables to the explicit table inventory, with Zod row schemas (strict) including the envelope and request shapes (loose enough to accept a later additive version), receipt-style inventory checks replaced by count checks (`next_handle`, per-contributor handles unique, `snapshot_history` ≤ 32).
- **Canonical digest** covers the four tables (stable key order, `canonicalJson` semantics already in `crypto.ts`).
- **Fenced ledger v4** adds, besides the v3 fields: `closedRequests: digest[]` (closed or expired), `deletedRequests: digest[]`, `replacedLinks: [{request: digest, linkGeneration}]`, `hiddenProposals: digest[]`, `withdrawnProposals: digest[]`, `blocks: [{request: digest, contributor: digest}]`. All identifiers are hashed as in v3. On restore the ledger is applied after the data: a closed request is not reopened, a deleted one is not resurrected, a replaced link keeps its newer generation (so an old token cannot come back), hidden/withdrawn/blocked state is re-applied, and a proposal already withdrawn has its content wiped again.
- **Authenticated** means the v3 mechanisms are kept: signed ledger (`HMAC`, key from the backup key), endpoint binding to a verified direct Neon host, source and generation fencing. The signature label becomes `edenforge-fenced-recovery-v4:`.
- Capability constants: dump and ledger `version`/`capability` literals accept `3` and `4` (v3 artifacts remain restorable), written artifacts are `4` once the control row says `4`.

### 9.2 Compatibility with existing artifacts

A v3 backup restores into a v4 schema with empty request tables and writes a v4 control row; a v4 backup is refused by a v3 runtime. A restore of an older ledger can never reopen or resurrect anything because a ledger only ever adds entries. Cross-version restore tests use the committed v3 fixtures (the existing `historical-recovery` and `team-sharing-legacy-restore` suites).

### 9.3 Token recoverability proof (P2 acceptance)

Create a request, copy its link, back up, restore into a disposable branch (new control generation), and assert that `deriveRequestToken` for the restored row returns the same token and that the digest resolves. Repeat with a rotated keyring (old key retained) and with the old key missing (resolve works, re-copy refused, Replace link works).

### 9.4 Runtime rollback

The previous runtime must fail closed on a database at capability 4 (it asserts `3`) and must tolerate the **new tables existing** while the flag is off. Rollback test: previous build against a migrated database with rows present; Production procedure stays the staged CLI path with writers paused and a post-release recovery checkpoint taken from a clone. Never run the migration on Production before the gates in §12.

## 10. Contextual Team Builder extraction

Reuse the pure pieces, not the editor: `operations.ts`, `formation.ts`, `picks.ts`, `roster.tsx` scope logic, `present.ts#ownershipFor`, `sidekicks.ts`. The editor/workspace stay untouched (they are bound to the Zustand library, Cloud revisions, receipts and Web Locks).

New: `src/features/strategy-requests/builder/` with a draft reducer (slots, selected slot, sidekicks, text, alias, guidance, videos), a `CollectionAvailability` adapter built from the snapshot (`awakened: null` → unknown; absent → "not shared as owned"), and the prototype layout: formation strip with a context bar, then roster, then explanation, alias, optional guidance, optional videos, sticky action bar. Draft persistence is `localStorage` keyed by request id and stores character ids and text only, never snapshot data, and is rebased on `snapshot-stale`.

## 11. YouTube, CSP and referrer policy

- Parser in §2.3; URLs are rebuilt from stored `id` and `start`; no autoplay, no other parameters; no server fetch of YouTube.
- **Click-to-load card** (prototype states: idle, loading, playing, unavailable; external link always present). The prototype's playing state is a labelled placeholder; production creates a sandboxed `youtube-nocookie.com` iframe only after the click.
- **CSP:** introduced first on `/r`, `/requests` and the proposal views as `Content-Security-Policy-Report-Only` in Preview, then enforced: `default-src 'self'`, `frame-src https://www.youtube-nocookie.com`, plus whatever Next.js and the current pages need (to be measured, not guessed). This is the project's first CSP; it ships behind the same flag and is not applied to existing routes until validated.
- **Referrer-policy risk (spike S2, before P6):** share routes send `no-referrer`; YouTube may refuse embeds without a referrer. The iframe's own `referrerpolicy` can send only the EdenForge origin. Test in real Chromium, Firefox and Safari with a synthetic video. If embedding fails, the shipped behavior is external link only; the prototype's "can't play here" state already covers it.

## 12. Feature flags and staged deployment

1. Flag off everywhere; migration `0013` and recovery v4 land dark (P2, P3). Preview branch with the flag on.
2. Gates before any Production enablement: recovery v4 rehearsal on a clone with the recorded evidence; rollback test; keyring lost-variable and rotation drills; backup-key second copy (still pending from the 2.0 closure) **and** keyring copy confirmed by the owner; Collection sharing and a failed OAuth callback in the smoke; CSP enforced in Preview; staged CLI release with writers paused and a post-release checkpoint.
3. Enable with the flag after the migration is in Production and recovery has taken a v4 checkpoint. Rollback = flag off first, then runtime rollback if needed.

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

| #   | Increment                            | Scope (exclusions)                                                                                                                                                                                                           | Depends on      | Files / contracts                                                                                                                                    | Acceptance and tests                                                                                                                                                                                                                                          |
| --- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Domain contracts and parser          | §2 schemas, limits as named constants, `parseYouTubeReference`, snapshot projection and per-form status derivation, error-code catalog. No DB, no UI.                                                                        | —               | `src/features/strategy-requests/{schema,limits,video,snapshot,status}.ts`, tests                                                                     | strictness, size and Unicode bounds, forward-compatible envelope, every parser accept/reject case, unknown≠false, ordered steps vs turn labels                                                                                                                |
| P2  | **Foundation: schema + recovery v4** | Migration `0013` (tables, RLS, constraints, indexes, resolver, capability 4), `schema.ts`, token derivation, backup/restore/digest/ledger v4, purge lists, rollback and cross-version tests, clone rehearsal. No API, no UI. | — (P1 optional) | `drizzle/0013_*.sql`, `src/server/db/{schema,recovery,sharing-recovery}.ts`, `src/server/strategy-requests/{crypto,purge}.ts`, `scripts/recovery.ts` | token recoverability proof (§9.3); v3 artifacts restore; v4 refused by v3 runtime; previous runtime tolerates tables; ledger prevents reopen/resurrect/unhide; purge verification; `db:verify`, `test:db`, `test:deletion`, `test:recovery`; rehearsal record |
| P3  | Requester service and API            | create, preview+confirm, refresh, close, reopen, extend, replace link, delete, list, unread count; owner quotas; resolver endpoint; `/r` headers. Flag off.                                                                  | P1, P2          | `src/server/strategy-requests/{service,http}.ts`, `src/app/api/strategy-requests/**`, `next.config.ts`                                               | authorization and isolation matrix, quotas, idempotency and replay, stale-refresh conflicts, link replacement, generic unavailable parity, no-store headers                                                                                                   |
| P4  | Contributor service and API          | create/edit/withdraw proposal, my-contributions read model, hide/restore/block/unblock, requester proposal reads, save marker, seen; budgets; `snapshot-stale`; `proposal-conflict`.                                         | P3              | same server dir, `src/app/api/strategy-requests/**`                                                                                                  | per-contributor and per-request caps under concurrency, block by identity, derived statuses never leak hide/block, closed-during-edit, duplicate submission, account deletion                                                                                 |
| P5  | Requester UI                         | nav item, `/requests` workspace, new-request dialog with full snapshot inspect, link ready, request detail, snapshot/refresh/replace/close dialogs. No public page.                                                          | P3              | `src/features/strategy-requests/*`, `src/app/(codex)/requests/**`, `app-shell.tsx`, `icon-paths.ts`                                                  | shared UI bar; storage isolation guest vs account; every dialog focus-contained; 320 nav fit                                                                                                                                                                  |
| P6  | Public page and VideoCard            | `/r` with all states, resolve client, guest return flow, `VideoCard`, CSP report-only then enforced per S2.                                                                                                                  | P3, S2          | `src/app/r/page.tsx`, `public-request-view.tsx`, `video-card.tsx`, `next.config.ts`                                                                  | five public states, no characters on closed/expired, no network before Play (request log), external link, sandboxed iframe attributes, CSP violations none                                                                                                    |
| P7  | Contextual builder (quick path)      | draft reducer, `FormationStrip`, roster scope, sidekicks, alias, explanation, send/edit, My contributions, stale rebase. Guidance editor excluded.                                                                           | P4, P6          | `src/features/strategy-requests/builder/**`                                                                                                          | prototype journey 2–4 end to end in Playwright; replace/remove/clear; stale rebase; keyboard; 320–1280                                                                                                                                                        |
| P8  | Detailed strategy editor and reader  | `PhaseEditor`, `StepEditor`, `PhaseList`, `AnotherForceMarker`, same-turn steps, reorder, expand/collapse; request and proposal video editing.                                                                               | P7              | `src/features/strategy-requests/guidance/**`                                                                                                         | ordered steps independent of turns, several actors, empty-step dropping, sticky phase header, long-strategy scan on 320, edit preserves all content                                                                                                           |
| P9  | Requester review and save            | proposal review, unread, hide/restore, block/unblock, Save to my teams with idempotent copy and saved marker, withdraw and edit effects on both sides, closed/expired semantics end to end.                                  | P4, P5, P8      | `src/features/strategy-requests/review/**`, `cloud-copy` adapter                                                                                     | copy retry and tombstone behavior, unread arithmetic incl. edited-after-seen, statuses on both sides across close/reopen/expire/extend/replace                                                                                                                |
| P10 | Hardening and release                | firewall rule, optional BotID, takedown command, accessibility pass, runbook section, Preview rehearsal with synthetic accounts, gates of §12, staged release, post-release checkpoint.                                      | all             | runbook, `scripts/`, Vercel config                                                                                                                   | the §12 gates with recorded evidence                                                                                                                                                                                                                          |

Order of risk validation: P2 first (recovery and token recoverability), then P1 in parallel, then S2 before P6. P1 and P2 touch disjoint files and can run concurrently.

## 15. Provisional limits and how they get measured

Named constants with tests; byte ceilings that are database checks require a migration to change, so they start generous. M1 snapshot bytes by catalog size; M2 envelope bytes at the maximum shape; M3 p95 resolve/create/edit latency; M4 request and proposal counts in the first rehearsal; M5 per-account write behavior. Current placeholders: title 120, description 2000, constraints 8×120, videos 3, note 200, phases 6, steps 20 per phase and 40 total, alias 40, explanation 4000, proposal JSON 48 KB, snapshot 512 KB, open 5 / retained 30 per owner, 40 active per request, 3 active per contributor per request, expiry 7/30/90, write budget 10 request and 20 proposal per day.

## 16. Open items

**Blockers (owner, before Production only, not before development):** (1) the second independent copy of the backup key (`backup-key.ps1 reveal`) pending since the 2.0 closure; (2) the password-manager copy of the token keyring and the two drills; (3) Alejandro's final visual confirmation of the prototype.

**Technical blocker candidate:** S2. If YouTube refuses embeds without a referrer in any target browser, the release ships external-link-only playback; no product decision is needed, only the recorded outcome.

**Confirmations requested, each with a default the plan already follows** (proceed unless Alejandro objects):

1. **X1, earlier-snapshot status.** Reader shows the "built on an earlier snapshot" banner and current-snapshot status only, not the contributor's historical awakening view, because superseded snapshots are not retained.
2. **X2, previous aliases.** Requester sees the current alias and up to three previous aliases of the same contributor identity (moderation integrity).
3. **X3, saved marker.** "Saved" on a proposal is a server-side requester marker set by the save command, independent of whether the saved team still exists.

No other product decision is open.

## 17. Recommended first Codex task

P2, because it proves the two riskiest assumptions (recovery v4, token recoverability) before any API or UI exists. The self-contained prompt is `docs/strategy-requests-codex-task-p2.md`.
