# Strategy Requests (EdenForge 2.1) — product discovery

Status: discovery for owner approval. Baseline `6b063ef`. No code, migration, UI or Production change is authorized by this document.
Tags: **[Fact]** verified in the repository at the baseline; **[Assumption]** product belief to validate; **[Proposal]** recommended decision; **[Risk]**; **[Later]**.

## 1. Product brief

A player stuck on a Superboss or challenge creates a **request**, reviews exactly which Collection data it discloses, and shares one link. Anyone with the link can read the request and the shared characters. Signed-in visitors build teams **from the requester's characters** and submit them as **proposals** with strategy, notes and optional turn-by-turn steps (including when to use Another Force). The requester reviews proposals grouped by request, saves one into their own Team Builder library, and closes the request when done. Closing stops new contributions and keeps existing feedback.

Not in scope: public feeds, chat, ratings, reputation, general moderation tooling, notifications infrastructure, equipment or Character Build data.

**[Proposal] Core stance.** Proposals are visible only to the requester and their author. The link grants _read of the request_ and the _ability to propose_, never visibility of other people's proposals. This removes most social-network surface (copying, brigading, ranking) and confines abuse to the requester's own inbox.

## 2. Confirmed repository facts that shape the design

- **[Fact] Collection sharing** (`hosted-share.ts`, `src/server/db/shares.ts`): owner-authenticated preview bound to a revision and privacy toggles `{stellar, rarity, points}`, review digest, immutable JSON snapshot (≤512 KB), random 24-byte token stored as SHA-256 digest, expiry 7/30/never, revocation, 12 active / 64 retained links, fragment URL resolved by a no-store POST, generic unavailable response.
- **[Fact] Team sharing** (`src/server/team-sharing/*`, migrations 0010–0012): `team_shares` with a strict `PublicTeam` projection (≤80 KB), keyring-derived tokens (owner can re-copy the link), `SECURITY DEFINER` resolver that also checks `account_deletions` and the Cloud control row, idempotent commands via UUIDv7 receipts, RLS on every table. Enabled in Production by `EDENFORGE_TEAM_SHARING_DEVELOPMENT=1`.
- **[Fact] Team domain** (`team-builder/model.ts`): strict `version: 1` schema, 4 frontline + 2 reserve slots, per-slot `intent` (120), assignment `notes` (1000), `strategyNotes` (4000), Main/Sub Sidekicks. No turn steps, no Another Force, no encounter field. The schema is `strictObject`: adding fields to `Team` would make previous runtimes and existing shared projections reject the data.
- **[Fact] Ownership** is a pure function: `ownershipFor(source: CollectionAvailability, form)` (`present.ts`) over a `Collection`. The roster (`roster.tsx`) and its Owned/All scope already consume only that function.
- **[Fact] Copy semantics**: `copyPublicTeam` makes an independent team with new IDs; Cloud copy uses an `origin` digest plus `team_deletions` tombstones so a repeated or retried copy is idempotent and a deleted copy is not resurrected. Copies never carry collection ownership.
- **[Fact] Accounts**: Neon Auth session verified fresh per protected call (`verifiedAccount`). There is **no self-service deletion endpoint**; deletion is the operator command `db:purge-account`, implemented twice (`account-lifecycle.ts` for pre-sharing databases, `team-sharing/purge.ts` for schema capability 3), each with an explicit table list, a tombstone in `account_deletions`, an advisory lock and a post-delete verification.
- **[Fact] Recovery** (`recovery.ts`, `sharing-recovery.ts`, runbook §§6, 11): backup v3 and the signed fenced ledger enumerate tables explicitly. A new table is invisible to backup, restore and the canonical digest until recovery is extended; a ledger entry is what stops a restore from resurrecting a revoked link or a deleted account. Checkpoints are taken from a clone, never from live.
- **[Fact] Abuse controls today** are limited: the resolver rate limit is per warm instance (documented as supplementary), quotas are per owner, there is no per-account write budget and no operator takedown command besides account purge.
- **[Fact] Release path**: Production Git deployments are cancelled by the Ignored Build Step; releases use the staged CLI procedure in `docs/release-2.0-runbook.md`.
- **[Fact] Navigation**: the shell lists My Collection, Shared view, Team Builder, Character Build (visual preview). Public read-only routes are `/s` (collection) and `/t` (team) with a token in the URL fragment. Workspace screens live in the `(codex)` route group.
- **[Fact] Stellar Awakening**: catalog `Form.stellar` expresses eligibility (tri-state in product rules: verified, verified unavailable, unknown); the Collection records per-form `owned`, `rarity`, `stellar` (awakened) and per-identity Light/Shadow points.

## 3. Product assumptions to validate

1. Requesters are willing to disclose owned characters to link holders if the preview is explicit.
2. Most helpful proposals are a team plus a short strategy; turn-by-turn steps are the differentiator for Superbosses.
3. A request typically gets under 15 proposals; 40 is a generous ceiling.
4. Another Force is a per-turn "use this turn" marker. Its exact in-game rules (cost, stacking, timing) are not verified in `team-builder-domain-research.md`; the model must not encode rules, only the author's instruction.

## 4. Requester and contributor journeys

### Requester

1. **Start.** Requests → New request. Enter challenge name (custom), problem description, constraints.
2. **Choose disclosure.** Pick the Collection source (Cloud collection, or Guest after signing in to publish a snapshot, same rule as team sharing), the three privacy toggles, and see the exact preview: characters, rarity, awakening, points as they will appear. The preview carries a review digest; any change invalidates it.
3. **Publish.** Choose expiry (7/30/90 days). Copy or natively share the link. Warning: anyone holding the link sees the request and the shared characters.
4. **Wait.** The workspace shows each request with open/closed state, proposal count and an unread count. No email or push.
5. **Review.** Open a request: proposals listed with contributor display name, team preview, strategy, steps. Mark seen, hide, or block a contributor for this request.
6. **Use.** Save to my teams: an independent editable team in the requester's Cloud or Guest library (strategy notes carried into `strategyNotes`; steps appended as text). Originals stay in the request.
7. **Refresh.** If the collection changed, refresh the snapshot (new preview and confirmation). Existing proposals are marked "built on an earlier collection".
8. **Close / reopen / delete.** Close stops new proposals and hides the collection from anonymous visitors. Reopen if needed. Delete removes the request, snapshot and all proposals.

### Contributor

1. Opens the link anonymously: sees title, description, constraints, expiry, and the shared characters (read-only, reusing the shared collection view). Primary action: **Propose a team**.
2. Not signed in → sign in (existing auth), return to the same request (existing `copy-return` pattern).
3. **Contextual builder.** Roster scope defaults to the requester's shared owned characters; Stellar/rarity shown per the requester's toggles; unknown data labelled unknown. An explicit "All characters" scope marks forms as _not shared as owned_.
4. Add strategy notes, per-slot intent and notes, Main/Sub Sidekicks, optional ordered steps; each step has text, an optional acting slot, and an Another Force marker.
5. Enter a display name (required, not the account name). Review, submit. The draft lives in this browser until submission.
6. **My contributions** lists their proposals with state; they can edit (closed requests are read-only) or withdraw.

## 5. Screen and navigation inventory

Navigation **[Proposal]**: add **Requests** as a fifth item (short label "Requests"; needs one approved icon path added to `icon-paths.ts`). Sidebar from 1024px, bottom navigation below. Badge shows unread count when signed in.

| Screen                       | Route                                    | Audience    | Notes                                                                                                              |
| ---------------------------- | ---------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------ |
| Requests workspace           | `/requests`                              | Signed in   | Tabs: **My requests** (open/closed groups, counts, unread) and **My contributions**. Signed-out state explains it. |
| New request                  | dialog/sheet in workspace                | Requester   | Form, disclosure toggles, exact preview, expiry, publish.                                                          |
| Request detail (requester)   | `/requests?r=<id>`                       | Requester   | Header, link actions, snapshot status, proposals list, close/reopen/refresh/delete.                                |
| Proposal review              | panel in detail                          | Requester   | Team view, strategy, steps, Save to my teams, Hide, Block.                                                         |
| Public request               | `/r#r=<token>`                           | Anyone      | Request text, shared characters, status, Propose action. Closed/expired/revoked: generic unavailable or closed.    |
| Proposal builder             | `/r#r=<token>` (signed in, builder mode) | Contributor | Contextual roster, strategy, steps, display name, review and submit. Reuses formation reducers, not the editor.    |
| My contribution              | row/panel in contributions tab           | Contributor | View, edit, withdraw.                                                                                              |
| Empty, error, unavailable    | all of the above                         | all         | Reuse `InlineNotice`; unavailable response is identical for missing, expired, revoked and deleted.                 |
| Save-to-library confirmation | existing copy dialog                     | Requester   | Reuse `team-sharing/copy-dialog`.                                                                                  |

Route names are provisional; confirm against the `/s` and `/t` convention before implementation.

## 6. Reuse analysis

### Genuinely reusable

| Capability                                                                                                  | Where                                                  | Use                                                                                                            |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Token creation, digest storage, no-store POST resolve, generic 404, `readBoundedJson`, `shareReply` headers | `share-http.ts`, `team-sharing/crypto.ts`              | Request link. Generalize the token derivation with a new domain-separation label; do not reuse the team label. |
| Privacy toggles, preview + review digest, `snapshotOf`                                                      | `collection/share.ts`, `hosted-share.ts`               | Requester snapshot content and preview.                                                                        |
| `SECURITY DEFINER` resolver pattern with tombstone and control-row checks                                   | `0011_team_sharing_primitives.sql`                     | Anonymous request read and contributor token check.                                                            |
| Account lock, `account_deletions`, advisory-lock discipline                                                 | `account-lifecycle.ts`                                 | All new writes.                                                                                                |
| `ownershipFor`, roster scope, formation reducers (`operations.ts`, `formation.ts`, `picks.ts`)              | `team-builder`                                         | Contextual builder fed with the requester's snapshot as a `CollectionAvailability`.                            |
| `PublicTeam` schema/projection, read-only team rendering                                                    | `team-sharing/projection.ts`, `team-view.tsx`          | Proposal team body and display.                                                                                |
| `copyPublicTeam`, `origin` digest, deletion tombstones, copy dialog                                         | `team-sharing/copy*.ts`, `team-builder/cloud-copy.tsx` | Save a recommended team.                                                                                       |
| Read-only chips/tiles, `Dialog`, `SegmentedControl`, `InlineNotice`, `Badge`, motion tokens                 | `components/ui`, `components/codex`                    | UI.                                                                                                            |
| UUIDv7 command IDs                                                                                          | `team-sharing/commands.ts`                             | Optional idempotency; see §7.                                                                                  |

### Looks reusable, is not

- **`editor.tsx` / `workspace.tsx`**: tied to the Zustand library, Cloud workspace revisions, receipts and Web Locks. A proposal draft must not enter the contributor's own library. Reuse the pure reducers and roster, write a thin draft shell.
- **`published-links.tsx`, `share-sheet.tsx`, `service.ts` quotas**: team-bound; limits 12/64 are hard-coded. Copy the pattern, not the code.
- **`allowLookup` rate limiter**: instance-local per route. It is not an abuse control for a write path.
- **`Team` schema**: cannot carry steps or Another Force (strict v1). Guidance belongs in the proposal envelope.
- **`purgeAccount` / `purgeTeamSharingAccount`**: two explicit lists. New tables must be added to the active one and to its tests, and the old path must keep refusing capability-3 databases.
- **Recovery v3**: not extensible by configuration. New tables require a v4 capability, backup, restore, digest and ledger changes (see §8).
- **Collection share table**: payload and resolver are Collection-specific; a request needs its own table and resolver.

## 7. Domain model and lifecycle

**[Proposal]** Three tables, all RLS-enabled, owned by the migration owner, accessed through the runtime role and `SECURITY DEFINER` functions for anonymous paths. No receipt tables: submissions use a client-generated UUID as primary key, so retries are idempotent (same ID and same content hash returns the original).

```
strategy_requests
  id uuid pk, owner_id text, token_digest text unique
  title (≤80), description (≤2000), constraints (≤1000)         -- plain text
  status 'open'|'closed', created_at, expires_at (not null), closed_at
  snapshot jsonb (strict, ≤512 KB), snapshot_privacy jsonb, snapshot_version int, snapshot_revision int
  seen_through timestamptz            -- requester's unread watermark
  revision int                        -- optimistic concurrency

strategy_proposals
  id uuid pk (client-generated), request_id fk, contributor_id text
  contributor_handle int              -- stable per request, shown as "Contributor n"
  display_name (≤40), content jsonb   -- {version, team: PublicTeam, guidance, ...}, ≤48 KB
  snapshot_version int, revision int
  state 'active'|'withdrawn'|'hidden'
  created_at, updated_at

strategy_request_blocks
  request_id, contributor_id          -- pk both
```

**Proposal envelope (v1).** `{ version: 1, team: PublicTeam, guidance: { summary?: ≤1000, steps?: ≤30 × { text ≤400, actor?: 0..5, anotherForce?: boolean } } }`. Strategy notes stay in `team.strategyNotes`. Turns are the array order; they are never stored as numbers.

**Character Build extension path.** A future build attaches to a slot by index inside the envelope (`team.slots[i]` in a later `PublicTeam` version, or `builds[i]` in envelope v2). Versioned envelope, optional additive fields, unknown fields from a newer version are hidden rather than fatal for older readers, and "Save to my teams" ignores what the receiving library cannot hold. Nothing in the tables above changes. Do not store equipment IDs or catalog references in this increment.

**Request lifecycle.** `open → closed → open` (owner), `open → expired` (time; treated as closed; owner may extend to a new `expires_at`), `any → deleted` (owner, or account purge). Expired and closed requests still list for the owner with all proposals.

**Proposal lifecycle.** Draft (browser only) → `active` → edited (revision +1, `updated_at`, "edited" marker for the requester) → `withdrawn` (contributor; hidden from the requester, count kept as "withdrawn") or `hidden` (requester; reversible; contributor sees "not shown to requester"? **[Decision D7]**). Edits and withdrawals only while the request is open. A saved library team is unaffected by any later change.

**Snapshots (D1).** Explicitly refreshed snapshot. `snapshot_version` increments on refresh; the snapshot is replaced (no history table). Each proposal keeps the version it was built on; if older than current, the requester sees "built on an earlier collection" and, per form, whether it is still shared as owned.

**Unavailable forms and Stellar.** The contextual roster derives per form: _owned_, _not shared as owned_ (indistinguishable from not owned or excluded, by design), and, when the requester shared awakening, _awakened / eligible not awakened / eligibility unknown_ using the existing tri-state. When the requester did not share awakening, the builder shows "Awakening unknown" and lets the author state an assumption in the step text. The proposal never claims a verified requirement. Rarity and Light/Shadow points work the same way: shown only if shared, otherwise unknown.

## 8. Privacy, spam prevention and account deletion

### Privacy rules

- Disclosure is explicit: preview of exact data, review digest, confirmation, warning that holders can forward the link. Unowned and unrecorded forms are never disclosed.
- Anonymous read exposes the request text and the snapshot only while the request is open and unexpired. **[Proposal D6]** Closed/expired requests return a minimal "closed" response (title and status) with no snapshot; revoked/deleted return the generic unavailable response.
- Proposals are never visible through the link. The contributor's account ID and email never leave the server; the requester sees `display_name` and "Contributor n" only. Display name is free text entered per proposal; the account name is never prefilled (Google names are real names).
- All text is plain text, no HTML, no autolinking, no remote images. Pages are `no-store`, `no-referrer`, `noindex`.
- Responses distinguish nothing between missing, revoked, expired-beyond-grace, fenced and malformed tokens.

### Spam and abuse (authentication is not a control)

Layered, in order of strength:

1. **Capability link**: only people the requester shares the link with can submit. Leaked links are revocable by closing, deleting or expiring.
2. **Hard bounds in the database**: request ≤5 open and ≤30 retained per owner; ≤40 active proposals per request; ≤3 active proposals per contributor per request; size checks on every JSON column; strict schemas on write.
3. **Per-account write budget stored in the database** (not per instance): e.g. 20 proposal writes and 10 request writes per rolling day, counted in a small counter table or on the contributor row. Failed validation counts.
4. **Requester controls**: hide a proposal, block a contributor for this request (blocked accounts cannot submit or edit; the response is generic), close the request.
5. **Platform rate limit** on `/api/strategy-requests/**` as a Vercel firewall rule (configuration, not code), plus optional BotID on submit. **[Risk]** the existing in-process limiter is not an aggregate budget.
6. **Operator takedown**: a documented command to close or delete a request by ID without purging the account. Needed because request text is public content on EdenForge's origin. No in-app reporting or moderation queue in the MVP.
7. **Expiry**: every request ends (default 30 days, maximum 90). No "never".

Residual risks: harassing text inside a request or proposal display name (bounded, takedown path only), account farming to evade per-account budgets (the per-request caps still hold), link scraping (24-byte tokens are not guessable).

### Account deletion and recovery rules

- **Requester account deleted**: requests, snapshots, proposals on them and blocks are deleted; links resolve as unavailable immediately through the existing `account_deletions` tombstone check. Teams the requester saved remain theirs until deleted with the account.
- **Contributor account deleted**: their proposals and blocks are deleted; requesters see them disappear. Teams a requester already saved remain (independent copies, consistent with Team Sharing).
- **Request deleted by owner**: proposals deleted; contributors see "Request unavailable" in My contributions.
- **Required code changes**: both purge lists, the post-delete verification and the account-deletion integration tests include the three tables.
- **Recovery v4**: backup and restore include the tables; the canonical digest includes them; the fenced ledger records deleted, closed and hidden/withdrawn entities and the ledger is applied on restore so a restore cannot reopen a closed request, resurrect a deleted request, or unhide a hidden proposal; `cloud_team_control` capability is raised; a rollback test proves the previous runtime tolerates the new tables. **[Risk]** this is the largest and most operationally sensitive part of the increment and cannot be deferred past Production enablement.
- Feature flag `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1`, absent in Production until the recovery gate and the staged release procedure are complete.

### Proposed limits (provisional, to measure)

| Item                                                       | Limit                                                          |
| ---------------------------------------------------------- | -------------------------------------------------------------- |
| Title / description / constraints                          | 80 / 2000 / 1000 chars                                         |
| Snapshot                                                   | ≤512 KB (existing collection ceiling)                          |
| Open requests / retained per owner                         | 5 / 30                                                         |
| Active proposals per request / per contributor per request | 40 / 3                                                         |
| Proposal JSON                                              | ≤48 KB; strategy notes 4000; steps ≤30 × 400; display name ≤40 |
| Expiry                                                     | 7, 30 (default), 90 days                                       |
| Writes per account per day                                 | 20 proposal, 10 request                                        |

## 9. Decisions requiring approval

| #   | Decision                                                 | Recommendation                                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Snapshot model: immutable, explicitly refreshed, or live | **Explicitly refreshed** snapshot, proposals pinned to a version. Live data leaks continuously and breaks reproducibility.                                                                                                                             |
| D2  | MVP disclosure control                                   | Owned forms + the three existing toggles. Per-character exclusion later unless you want it in the first release.                                                                                                                                       |
| D3  | Who sees proposals                                       | Requester and author only.                                                                                                                                                                                                                             |
| D4  | Multiple proposals per contributor                       | Yes, 3 active per request; edit and withdraw while open.                                                                                                                                                                                               |
| D5  | Contributor identity                                     | Per-proposal free-text display name, never the account name or email; "Contributor n" handle for blocking.                                                                                                                                             |
| D6  | Anonymous view after close/expiry                        | Minimal closed notice, no snapshot.                                                                                                                                                                                                                    |
| D7  | Requester moderation                                     | Hide (reversible) and block per request. Whether hidden proposals are shown to the author as "hidden" or silently: recommend silently (no signal to harasser) with the author's list showing "Not shown". Operator takedown command, no reports queue. |
| D8  | Navigation                                               | New top-level **Requests** item.                                                                                                                                                                                                                       |
| D9  | Contributor scope                                        | Owned-by-requester by default; opt-in "All characters" marked not shared as owned.                                                                                                                                                                     |
| D10 | Notifications                                            | None beyond an in-app unread badge from a server watermark; no email, push or realtime.                                                                                                                                                                |
| D11 | Expiry                                                   | Mandatory, default 30 days, maximum 90.                                                                                                                                                                                                                |
| D12 | Release gating                                           | Dark behind a flag; Production only after recovery v4, rollback test and the staged release path; Collection sharing smoke and failed OAuth callback included this time.                                                                               |
| D13 | Another Force                                            | Author marker only, no rules encoded, until the mechanic is verified.                                                                                                                                                                                  |

## 10. Design brief for Claude Design

**Goal.** Design the Strategy Requests experience inside the existing EdenForge Design System (Traveller's Codex): semantic tokens only, Marcellus for headings and names, Source Sans 3 for interface, teal for ownership, gold only as ornament and hairline, antique-gold stars for Stellar Awakening. Reuse `Button`, `Dialog` (centred ≥640px, bottom sheet below), `SegmentedControl`, `InlineNotice`, `Badge`, `FormChip`, `PortraitTile`, `CharacterRecord`, read-only `role="img"` chips. New components only where listed below.

**Screens and states** (light and dark, 390, 768 and 1280 widths):

1. Requests workspace: **My requests** grouped Open / Closed; each row shows challenge name, state, expiry, proposal count, unread pill. **My contributions** tab: proposal rows with state (Active, Withdrawn, Not shown, Request closed, Request unavailable). Empty, signed-out and error states.
2. New request: name, description, constraints, source, three disclosure toggles, exact preview with counts, expiry, publish, link result with native share and copy fallback.
3. Request detail (requester): link block with copy, snapshot status (version, "refresh available"), proposals list with unread dots, close/reopen/delete, "built on an earlier collection" marker.
4. Proposal review: team formation (4+2, Main/Sub), strategy, numbered steps with an Another Force marker and optional acting slot, author display name, edited indicator, actions Save to my teams, Hide, Block.
5. Public request: request text, shared characters (read-only), expiry, primary **Propose a team**; closed, expired and unavailable variants.
6. Proposal builder: contextual roster (requester's characters, per-form status chips: owned, awakened, eligible, unknown, not shared), formation, strategy, **Step list** (new component: add, reorder with keyboard and touch alternatives, remove, Another Force toggle, actor picker), display name, review and submit; draft-saved indicator.

**New components**: `StepList` (ordered, reorderable, announces moves), `AnotherForceMarker` (token-based, not a game asset), `RequestRow`, `ProposalRow`, `StatusPill`, `DisclosurePreview` (adapts the existing shared-view preview).

**Rules**: plain-text rendering only; every disclosure shows what is and is not shared; unknown is a visible state, never hidden; no social affordances (no likes, comments, follower or ranking visuals); keyboard order and focus return after dialogs; touch targets ≥44px; respect reduced motion; no new colors outside tokens; no invented game art. Use verified sample data (existing catalog forms) and a fictional Superboss name so no asset or copyrighted text is invented.

**Deliverable**: a prototype of the flows above plus a short list of any token or component proposals. Compare against the running app with the existing visual review procedure in `docs/design-system.md`.

## 11. Implementation sequence

Each increment is independently mergeable, tested and dark; Production stays unchanged until the last.

1. **Domain and logic (no database).** Zod schemas for request, snapshot projection, proposal envelope and limits; requester snapshot as a `CollectionAvailability`; per-form status derivation (§7). Unit tests including strictness, size bounds, invalid Unicode, forward compatibility of the envelope. _Verify:_ `pnpm test`, typecheck, lint.
2. **Data and requester API.** Migration `0013` (three tables, RLS, constraints, resolver functions), token generalization, create/preview/refresh/close/reopen/delete/extend, per-owner quotas, purge-list updates, operator takedown command. _Verify:_ integration tests (authorization, RLS, token digest, tombstones, quotas, account deletion), `db:verify`.
3. **Recovery v4 and rollback.** Backup/restore/digest/ledger for the three tables, capability bump, rollback test with the previous runtime, clone rehearsal following the runbook. _Verify:_ recovery integration tests and a rehearsal record. Gate for any later Production enablement.
4. **Requester UI.** Requests nav item, workspace, new-request flow with preview, link actions, detail with empty state, public request page (read-only, all states). _Verify:_ Playwright at 390/768/1280, light and dark, console and requests clean, storage isolation between guest, account and anonymous contexts.
5. **Contributor flow.** Contextual builder, `StepList`, submit, My contributions edit/withdraw, per-contributor and per-account budgets, block checks. _Verify:_ integration and browser tests including retry, closed-during-edit, blocked contributor, duplicate submission, size limits, keyboard and touch step reordering.
6. **Requester review.** Proposals grouped under the request, unread watermark and badge, hide/block, Save to my teams with idempotent copy, close/reopen. _Verify:_ copy-retry and deletion-tombstone behavior, unread arithmetic, edited-after-seen.
7. **Hardening and release.** Firewall rule, optional BotID on submit, accessibility pass, runbook section, Preview smoke with synthetic accounts, then staged Production release with a post-release recovery checkpoint; smoke includes Collection sharing and a failed OAuth callback. _Verify:_ the runbook gates.

Increments 1, 2 and 3 can run without any UI approval. Increment 4 should wait for the Claude Design output and decisions D1–D9.

## 12. Technical risks

1. **Recovery coverage** (increment 3): the cost and the main source of data-integrity regressions.
2. **Public write surface**: the first feature where signed-in strangers write rows tied to someone else's data. The layered controls in §8 are required together, not individually.
3. **Disclosure semantics**: "not shared as owned" must never be rendered as "not owned".
4. **Strict schemas**: guidance outside the `Team` schema is a deliberate constraint; mixing it in would break the rollback guarantee.
5. **Request text as public content** on EdenForge's origin: takedown path and plain-text rendering are mandatory.
6. **Token recoverability**: deriving tokens from the keyring (so the owner can re-copy the link) ties request links to key custody. The independent key-custody item from the 2.0 closure is a prerequisite to enable this in Production.

## 13. Future extensions

Character Build and equipment per slot, per-character disclosure exclusions, proposal history, notification by email, reporting, community-visible proposals, comparison of a proposal against the viewer's own collection, request templates for recurring Superbosses.
