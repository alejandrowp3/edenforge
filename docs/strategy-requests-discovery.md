# Strategy Requests (EdenForge 2.1) — product discovery

Status: discovery, reconciled with the refined design (§14) and followed by `docs/strategy-requests-technical-plan.md`; **product decisions D1–D16 approved by the owner; numeric limits remain provisional** until measured. Baseline `6b063ef`. This document authorizes no code, migration, UI or Production change. Visual exploration happens in Claude Design from the handoff package described in `docs/strategy-requests-design-handoff.md`; final design and implementation have not started, and the PR stays Draft until a design is selected.

Accepted directions (provisional): explicitly refreshed and versioned Collection snapshots; proposals private to the requester and the respective contributor; public contributor aliases that never expose Google names or email; closing stops new feedback and keeps existing proposals; anonymous visitors see a minimal closed page; a dedicated Requests navigation item; in-app unread indicators; manual Another Force markers with no combat simulation; feature-gated release with compatible recovery and rollback. **Every numeric limit in this document is provisional until supported by measurements** (§8.4).

**Approved MVP requirement (added after the discovery review): optional YouTube video references** on both requests and proposals, up to a provisional three each. See §7.1.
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
- **[Fact] Browser hardening**: share routes send `Referrer-Policy: no-referrer`, `no-store` and `noindex`. There is currently **no Content-Security-Policy**, so no `frame-src` allowance or restriction exists for third-party embeds, and no component loads third-party content.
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
   Optional videos (up to three) are added in step 1 and appear in the preview with a note that viewers contact YouTube when they play one and that a video can identify the requester's channel.
4. **Wait.** The workspace shows each request with open/closed state, proposal count and an unread count. No email or push.
5. **Review.** Open a request: proposals listed with contributor display name, team preview, strategy, steps. Mark seen, hide, or block a contributor for this request.
6. **Use.** Save to my teams: an independent editable team in the requester's Cloud or Guest library (strategy notes carried into `strategyNotes`; steps appended as text). Originals stay in the request.
7. **Refresh.** If the collection changed, refresh the snapshot (new preview and confirmation). Existing proposals are marked "built on an earlier collection".
8. **Close / reopen / delete.** Close stops new proposals and hides the collection from anonymous visitors. Reopen if needed. Delete removes the request, snapshot and all proposals.

### Contributor

1. Opens the link anonymously: sees title, description, constraints, expiry, and the shared characters (read-only, reusing the shared collection view). Primary action: **Propose a team**.
2. Not signed in → sign in (existing auth), return to the same request (existing `copy-return` pattern).
3. **Contextual builder.** Roster scope defaults to the requester's shared owned characters; Stellar/rarity shown per the requester's toggles; unknown data labelled unknown. An explicit "All characters" scope marks forms as _not shared as owned_.
4. **Two depths, one flow.** The quick path is the contribution: pick up to six characters, optionally Main/Sub, and write a short explanation. That is enough to submit. Below the explanation an optional **Add a detailed strategy** section opens a plan organized in **phases** (for example "Opening", "Barrier phase", "Burst") that each hold ordered turn steps. Each step has text, an optional acting slot and an Another Force marker. Nothing in the detailed section is ever required, and a contribution with no steps is a first-class proposal, displayed with the same prominence.
5. Enter an alias (required, not the account name; remembered in this browser as a suggestion only). Minimum to submit: alias plus at least one assigned character; the explanation is encouraged, not mandatory. Review, submit. A draft lives in this browser until submission and stores character and gear IDs and text only, never the requester's snapshot data; "Start from it" copies the characters and gear of the team the requester shows into the draft.
6. **Optional videos.** The contributor can paste up to three YouTube links (watch, short link, shorts or embed form, with a timestamp), each with an optional short description and start time. A pasted link is validated and shown as a preview card before submission; an invalid link explains why without blocking the rest of the proposal.
7. **My contributions** lists their proposals with state; they can edit (closed requests are read-only) or withdraw.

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

**Proposal envelope (v1, versioned).** `{ version: 1, team: PublicTeam, guidance?: { summary?, phases?: [{ title?, steps: [{ text, actor?: 0..5, anotherForce?: boolean }] }] } }`. The short explanation is `team.strategyNotes` (existing `PublicTeam` field, so the proposal team stays a valid `PublicTeam` and copies into Team Builder with no conversion). `guidance` is entirely optional; a proposal without it is complete. A flat list of steps is one untitled phase, and a plan without phases is the default shape. Turns are array order, never stored numbers. Phase and step counts are provisional limits (§8.4).

**Character Build is an explicit future extension, not dropped.** Builds attach per slot in a later envelope version (`builds[slot]`) or in a later `PublicTeam` version. Rules that keep today's decisions compatible: the envelope and `PublicTeam` stay versioned and strict; DB constraints check only object type, size and a version value, never the shape of future fields; an older reader hides content from a newer version instead of failing; "Save to my teams" drops what the receiving library cannot hold. No table in §7 changes when builds arrive, and nothing in this increment stores equipment IDs.

**Character Build extension path.** A future build attaches to a slot by index inside the envelope (`team.slots[i]` in a later `PublicTeam` version, or `builds[i]` in envelope v2). Versioned envelope, optional additive fields, unknown fields from a newer version are hidden rather than fatal for older readers, and "Save to my teams" ignores what the receiving library cannot hold. Nothing in the tables above changes. Do not store equipment IDs or catalog references in this increment.

### 7.1 Video attachments (approved MVP requirement)

**Goal.** Requests (a clip of the failed fight) and proposals (a run demonstrating the strategy) can reference YouTube videos. Nothing is hosted, downloaded or proxied.

**Stored shape.** A bounded array of references, never a URL or HTML: `videos?: [{ id: 11-character YouTube ID, start?: whole seconds, note?: plain text }]`, at most **3** (provisional). On a request it is a column on `strategy_requests`; on a proposal it is a field of the versioned envelope beside `team` and `guidance`, **not** inside `PublicTeam`, so `PublicTeam` compatibility and rollback are unchanged. The shape is versioned with the envelope and request schema.

**Server-side validation and normalization (single shared parser, also used by the client for previews).**

- Accepted hosts only: `youtube.com`, `www.youtube.com`, `m.youtube.com`, `youtu.be`, and `youtube-nocookie.com` for the `/embed/` path. Accepted forms: `/watch?v=`, `youtu.be/<id>`, `/shorts/<id>`, `/live/<id>`, `/embed/<id>`. Anything else, including other embed hosts, pasted `<iframe>` HTML, `javascript:` or `data:` URLs, userinfo, ports and look-alike hosts, is rejected with a stable code.
- The ID must match `^[A-Za-z0-9_-]{11}$`. Playlist, index, channel and unknown parameters are discarded, not stored.
- Timestamps: `t` and `start` accept seconds (`90`, `90s`) and `1h2m3s` forms; the result is whole seconds within a provisional bound. An explicit start field overrides a timestamp in the URL. Invalid or out-of-range timestamps are dropped with a warning rather than failing the whole proposal.
- Description: plain text, trimmed, provisional ≤200 characters, same invalid-Unicode and null-character checks as other text.
- The server **never fetches** YouTube (no oEmbed, no title, no availability check, no thumbnail proxy), so there is no outbound request surface or SSRF risk. Consequence: EdenForge cannot know whether a video exists, is private or is embeddable.
- Duplicate IDs within one list are collapsed.

**Rendering.** The URLs are reconstructed in code from the stored ID and start, never taken from stored text: `https://www.youtube-nocookie.com/embed/<id>?start=<n>&rel=0` for the player and `https://www.youtube.com/watch?v=<id>&t=<n>s` for the external link. There is no autoplay parameter and no other parameter is configurable.

- **Click-to-load by default [Proposal D16].** The page shows a card (description, start time, "Play here", "Open on YouTube") and creates the iframe only after the user chooses to play. This satisfies lazy loading and avoids contacting Google merely by opening a request link. No thumbnail is requested by default, because loading it would also contact Google.
- The iframe uses `loading="lazy"`, a restrictive `sandbox`, `allow` without autoplay, and `referrerpolicy` set explicitly. **[Risk, unverified]** YouTube may refuse embedded playback when the page sends no referrer, and EdenForge share routes send `no-referrer`. The iframe-level policy would send only EdenForge's origin (never the path, query or fragment token) to YouTube. This needs a test in a browser before the policy is chosen.
- **External link fallback** is always present next to the player and is the only control shown if the embed fails to load, the video is unavailable or embedding is disabled by its owner. The link opens with `rel="noopener noreferrer"` in a new tab.
- A Content-Security-Policy is introduced for the affected routes with `frame-src https://www.youtube-nocookie.com` and nothing broader. This is the first CSP in the project and must be validated against the existing pages and Next.js behavior in a Preview before release.

**Privacy.** Request videos are visible to every link holder, so the preview says so, and also warns that a video link can identify the requester's channel. Proposal videos have the same visibility as the proposal (requester and author only). Playing a video lets YouTube see the viewer; EdenForge does not mediate that. Closed and expired requests show no videos on the anonymous closed page. A snapshot refresh does not touch videos.

**Editing, deletion, recovery.**

- Edits go through the same revision as the parent row. Withdrawing or hiding a proposal hides its videos with it; closing a request keeps request videos for the owner.
- Videos are columns of rows that already exist, so request deletion, account purge and expiry remove them with no extra purge list and no extra tombstones. The post-delete verification already checks the rows.
- Recovery v4 backs them up, restores them and includes them in the canonical digest as part of the three tables. The fenced ledger needs no new entity: it already records deleted and closed requests and hidden or withdrawn proposals, and a restore that respects those entries also drops their videos.
- A rollback test must show the previous runtime tolerating the extra column or field.
- **Save to my teams** copies the team and explanation only. Videos stay in the request, and the dialog says so **[Proposal D15]** (alternative: append canonical watch URLs as plain text to `strategyNotes` if space allows).

**Abuse.** A video can contain abusive material even though the reference is harmless. Controls: link-only visibility, per-request and per-contributor caps, hide and block, the operator takedown command (which also removes videos), and no automatic title or thumbnail fetching. Spam links outside YouTube are not representable.

**Request lifecycle.** `open → closed → open` (owner), `open → expired` (time; treated as closed; owner may extend to a new `expires_at`), `any → deleted` (owner, or account purge). Expired and closed requests still list for the owner with all proposals.

**Proposal lifecycle.** Draft (browser only) → `active` → edited (revision +1, `updated_at`, "edited" marker for the requester) → `withdrawn` (contributor; hidden from the requester, count kept as "withdrawn") or `hidden` (requester; reversible; contributor sees "not shown to requester"? **[Decision D7]**). Edits and withdrawals only while the request is open. A saved library team is unaffected by any later change.

**Snapshots (D1) and what a refresh does.**

- A refresh is requested by the owner, shows a new exact preview with a new review digest, and requires confirmation. It increments `snapshot_version` and **replaces** the stored snapshot; no history table. The requester can use a refresh to share more or less than before (toggles can be narrowed).
- **Existing proposals** keep their `snapshot_version`, stay active and are never deleted or silently edited. A proposal contains only form IDs and author text, so it holds no copy of the requester's collection. The requester sees "built on an earlier collection" and, per form, whether it is still shared as owned in the current version. Nothing is recomputed into the proposal.
- **Contributor access** is unchanged by a refresh: the same link works, and My contributions is keyed by account and proposal ID, not by the link. The contributor's in-progress draft is rebased when the builder loads the new version: slots are kept, forms no longer shared are flagged (not removed), and the contributor confirms. A submission carrying an older version is rejected with a stable code so the builder can rebase; it is not silently accepted. Editing an old proposal rebases it to the current version.
- **Previously disclosed data.** The old snapshot disappears from EdenForge's database and from future reads. EdenForge cannot recall what link holders already saw, copied or screenshotted, and the share dialog says so before any narrowing refresh. Contributor drafts never persist snapshot data; a draft begun with "Start from it" holds the characters and gear of the team the requester shows, for up to 30 days in that browser; request data only lives in memory and in the query cache for the visit.
- **Close, expiry and delete** withhold or remove the snapshot from anonymous reads; close and expiry keep it for the owner so the request can reopen. Delete removes it. Blocking a contributor stops writes but not reading; cutting off reading is done by closing, deleting or, if approved, replacing the link (D14 below).
- **D14 (new, small): replace link.** An owner action that issues a new token and invalidates the old one while keeping the request, snapshot and proposals. It is the only way to cut off a leaked link without closing the request. Needs a `link_generation` counter, no new table.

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

### 8.3 Key custody: backup encryption key vs request-token keyring

These are different secrets with different failure modes and must be tracked separately.

|               | Backup encryption key                                                                                                                                        | Token keyring (`EDENFORGE_TEAM_SHARE_KEYRING`)                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protects      | Confidentiality of backup and ledger files at rest                                                                                                           | Unguessability and re-derivability of share tokens; review MACs                                                                                                                                                                                                                 |
| Lives in      | DPAPI key file on the owner's machine, plus an independent copy the owner still has to store                                                                 | Sensitive Vercel variable, plus a password-manager copy (runbook F2)                                                                                                                                                                                                            |
| If **lost**   | Existing encrypted backups become unreadable; live service is unaffected. Recovery requirement: a second independent copy held before relying on any backup. | Live links keep resolving (the database stores only token digests). The owner can no longer re-copy a link or issue new ones until a new key version is added; the old version is needed to re-derive old tokens. Recovery requirement: password-manager copy of every version. |
| If **leaked** | Backups can be read by whoever holds them as well                                                                                                            | Anyone who also knows the derivation inputs could derive tokens; rotate by adding a new current version and replacing affected links                                                                                                                                            |
| Rotation      | Re-encrypt backups with a new key; keep the old one until retention ends                                                                                     | Add a version, keep old versions while their links live                                                                                                                                                                                                                         |

Consequences for Strategy Requests **[Proposal]**:

- Use a distinct derivation label for request tokens so a share token can never equal a request token.
- Current team-share derivation inputs include the control-row `generation`, and the v3 restore creates a new generation and empties the receipt tables. A restored database could therefore not re-derive pre-restore links. For requests, derive from `(owner, request id, link_generation, key version)` and store the key version and generation on the request row, so re-copy needs only the keyring and survives a restore. Verify in increment 3.
- Enabling Requests in Production is gated on the keyring being generated, stored in the password manager and rehearsed (lost-variable and rotation drills), **and** on the backup-key second copy that is still pending from the 2.0 closure. Neither confirmation substitutes for the other.

### 8.4 Proposed limits (provisional, to measure)

Every figure below is a placeholder chosen from existing precedents (12/64 share quotas, 80 KB and 512 KB payload ceilings). None is a commitment. Before implementation the increments measure realistic proposal and snapshot byte sizes, request and proposal counts in the first Preview rehearsal, p95 write and resolve latency, and per-account write behavior. Limits ship as named constants with tests and may change before Production without a migration, except byte ceilings that are database checks.

| Item                                                       | Placeholder                                                                      |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Title / description / constraints                          | 80 / 2000 / 1000 chars                                                           |
| Snapshot                                                   | ≤512 KB (existing collection ceiling)                                            |
| Open requests / retained per owner                         | 5 / 30                                                                           |
| Active proposals per request / per contributor per request | 40 / 3                                                                           |
| Proposal JSON                                              | ≤48 KB; explanation 4000; phases ≤6 and steps ≤30 in total, each ≤400; alias ≤40 |
| Expiry                                                     | 7, 30 (default), 90 days                                                         |
| Writes per account per day                                 | 20 proposal, 10 request                                                          |

## 9. Decisions requiring approval

**All of D1–D16 are approved**, including the recommended option in each row below. The numeric limits in §8.4 and elsewhere are placeholders that remain provisional. The pull request description records each decision with alternatives and consequences.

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
| D14 | Replace link                                             | Owner action that issues a new token and invalidates the old one, keeping the request, snapshot and proposals. Alternative: close and recreate. Consequence: needs a `link_generation` counter, no new table.                                          |
| D15 | YouTube videos in Save to my teams                       | Not copied; the request keeps them. Alternative: append canonical URLs to strategy notes. Consequence: Team schema untouched; deleting the request loses the reference.                                                                                |
| D16 | Embed loading                                            | Click-to-load card, no thumbnail, nocookie player. Alternative: eager iframe with thumbnail. Consequence: no Google contact on page load; one extra click.                                                                                             |

## 10. Design brief for Claude Design

**Goal.** Design the Strategy Requests experience inside the existing EdenForge Design System (Traveller's Codex): semantic tokens only, Marcellus for headings and names, Source Sans 3 for interface, teal for ownership, gold only as ornament and hairline, antique-gold stars for Stellar Awakening. Reuse `Button`, `Dialog` (centred ≥640px, bottom sheet below), `SegmentedControl`, `InlineNotice`, `Badge`, `FormChip`, `PortraitTile`, `CharacterRecord`, read-only `role="img"` chips. New components only where listed below.

**Screens and states** (light and dark, 390, 768 and 1280 widths):

1. Requests workspace: **My requests** grouped Open / Closed; each row shows challenge name, state, expiry, proposal count, unread pill. **My contributions** tab: proposal rows with state (Active, Withdrawn, Not shown, Request closed, Request unavailable). Empty, signed-out and error states.
2. New request: name, description, constraints, source, three disclosure toggles, exact preview with counts, expiry, publish, link result with native share and copy fallback.
   Add up to three optional videos (paste a link, preview card, description, start time, remove) with the disclosure note about viewers contacting YouTube and channel identification.
3. Request detail (requester): link block with copy, snapshot status (version, "refresh available"), proposals list with unread dots, close/reopen/delete, "built on an earlier collection" marker.
4. Proposal review: team formation (4+2, Main/Sub), the short explanation, optional phases with numbered steps and Another Force markers (collapsed by default when absent, never rendered as an empty plan), alias, edited indicator, actions Save to my teams, Hide, Block.
   Video cards appear under the explanation with Play here and Open on YouTube.
5. Public request: request text, shared characters (read-only), expiry, primary **Propose a team**; closed, expired and unavailable variants.
6. Proposal builder, **two depths in one screen**: (a) quick path: contextual roster (requester's characters, per-form status chips: owned, awakened, eligible, unknown, not shared), formation, one short explanation field, alias, Submit, fully usable on a phone in a few taps; (b) an optional, collapsed **Add a detailed strategy** section with phases and a **Step list** (add phase, add step, reorder with keyboard and touch alternatives, remove, Another Force toggle, acting-slot picker). Show the draft-saved indicator and a snapshot-updated state that rebases the draft. The primary action never depends on the detailed section.

**New components**: `PhaseList` and `StepList` (ordered, reorderable, announce moves), `AnotherForceMarker` (token-based, not a game asset), `RequestRow`, `ProposalRow`, `StatusPill`, `DisclosurePreview` (adapts the existing shared-view preview).

**Video attachment flows (approved requirement).** Design: (1) **Add video** field with paste, instant validation, normalized preview card and the specific error states (not a YouTube link, embed or iframe HTML not accepted, invalid timestamp ignored, limit of three reached); (2) description and start-time inputs with a timestamp-format hint; (3) the **VideoCard** in four states: click-to-load, playing inline (no autoplay, lazy), embed unavailable (external link only) and loading; (4) request-detail, public-request, proposal-review and My-contributions placements; (5) edit and remove with focus return; (6) the closed-request page with no video; (7) mobile and keyboard behavior, including a visible focus order across card, play and external link, and 44px targets. Use no YouTube branding assets beyond a plain text link; the player itself is YouTube's.

Additional components: `VideoAttachmentField`, `VideoCard`.

**Rules**: plain-text rendering only; every disclosure shows what is and is not shared; unknown is a visible state, never hidden; no social affordances (no likes, comments, follower or ranking visuals); keyboard order and focus return after dialogs; touch targets ≥44px; respect reduced motion; no new colors outside tokens; no invented game art. Use verified sample data (existing catalog forms) and a fictional Superboss name so no asset or copyrighted text is invented.

**Status**: this brief is prepared but design has not started. Final design starts after the open decisions are reviewed.

**Deliverable**: a prototype of the flows above plus a short list of any token or component proposals. Compare against the running app with the existing visual review procedure in `docs/design-system.md`.

## 11. Implementation sequence

Each increment is independently mergeable, tested and dark; Production stays unchanged until the last.

1. **Domain and logic (no database).** Zod schemas for request, snapshot projection, proposal envelope and limits; requester snapshot as a `CollectionAvailability`; per-form status derivation (§7). Unit tests including strictness, size bounds, invalid Unicode, forward compatibility of the envelope. _Verify:_ `pnpm test`, typecheck, lint.
   Includes the pure `parseYouTubeReference` parser and the bounded video schema, with tests for every accepted and rejected form, timestamp variants, look-alike hosts, iframe HTML, ports and userinfo, duplicates and limits.
2. **Data and requester API.** Migration `0013` (three tables, RLS, constraints, resolver functions), token generalization, create/preview/refresh/close/reopen/delete/extend, per-owner quotas, purge-list updates, operator takedown command. _Verify:_ integration tests (authorization, RLS, token digest, tombstones, quotas, account deletion), `db:verify`.
3. **Recovery v4 and rollback.** Backup/restore/digest/ledger for the three tables, capability bump, rollback test with the previous runtime, clone rehearsal following the runbook. _Verify:_ recovery integration tests and a rehearsal record. Gate for any later Production enablement.
4. **Requester UI.** Requests nav item, workspace, new-request flow with preview, link actions, detail with empty state, public request page (read-only, all states). _Verify:_ Playwright at 390/768/1280, light and dark, console and requests clean, storage isolation between guest, account and anonymous contexts.
5. **Contributor flow.** Contextual builder with the quick path first, then the optional phases and steps, submit, My contributions edit/withdraw, per-contributor and per-account budgets, block checks. _Verify:_ integration and browser tests including retry, closed-during-edit, blocked contributor, duplicate submission, size limits, keyboard and touch step reordering.
6. **Requester review.** Proposals grouped under the request, unread watermark and badge, hide/block, Save to my teams with idempotent copy, close/reopen. _Verify:_ copy-retry and deletion-tombstone behavior, unread arithmetic, edited-after-seen.
7. **Hardening and release.** Firewall rule, optional BotID on submit, accessibility pass, runbook section, Preview smoke with synthetic accounts, then staged Production release with a post-release recovery checkpoint; smoke includes Collection sharing and a failed OAuth callback. _Verify:_ the runbook gates.
   Also: CSP `frame-src` for the YouTube embed host, the referrer-policy decision verified in a real browser, and a smoke of embed and fallback with a synthetic video.

Increments 1, 2 and 3 can run without any UI approval. Increment 4 should wait for the Claude Design output and decisions D1–D9.

## 12. Technical risks

1. **Recovery coverage** (increment 3): the cost and the main source of data-integrity regressions.
2. **Public write surface**: the first feature where signed-in strangers write rows tied to someone else's data. The layered controls in §8 are required together, not individually.
3. **Disclosure semantics**: "not shared as owned" must never be rendered as "not owned".
4. **Strict schemas**: guidance outside the `Team` schema is a deliberate constraint; mixing it in would break the rollback guarantee.
5. **Request text as public content** on EdenForge's origin: takedown path and plain-text rendering are mandatory.
6. **Two different keys, two different custody problems** (§8.3). Do not treat the 2.0 backup-key custody item as covering request links.
7. **Third-party embeds**: the first third-party content in the product. It needs a CSP, a verified referrer-policy decision (YouTube may reject embeds that arrive with no referrer), a no-contact-until-play default and a working external-link fallback. EdenForge cannot verify video existence or embeddability by design.

## 13. Future extensions

Character Build and equipment per slot, per-character disclosure exclusions, proposal history, notification by email, reporting, community-visible proposals, comparison of a proposal against the viewer's own collection, request templates for recurring Superbosses.

## 14. Reconciliation with the refined design baseline

Baseline: artifact `7f42380e-13dc-4881-ad0c-07434aab5bd7`, page `Strategy Requests.dc.html` (published as `1796782786-d1cc`; hashes and package in the technical plan §0). Where this section differs from §§4–10, this section wins. The prototype is a reference, not a contract.

| Topic                    | Reconciled contract                                                                                                                                                                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multiple actors per step | A step has `actors: int[]` (unique slots 0..5), not a single `actor` (technical plan §2.1)                                                                                                                                                                              |
| Steps vs turns           | Order is array order; `turn` is an optional display label that may repeat and is never validated against order. Phases remain optional                                                                                                                                  |
| Sidekicks                | Main and Sub use the existing `PublicTeam.sidekicks`; no change to `PublicTeam` v1                                                                                                                                                                                      |
| Contributor identity     | Stable per request by account id with a handle `Contributor n`; alias is free text per proposal; up to three previous aliases are visible to the requester. Block and unblock act on the identity, never the alias                                                      |
| Moderation visibility    | Author sees derived statuses (Active, Not shown, Request closed, Request expired, Withdrawn, Request unavailable); hide and block are indistinguishable to the author (D7)                                                                                              |
| Saved copies             | Save to my teams makes an independent copy; guidance and videos stay with the proposal (D15); a server-side "saved" marker is set on the proposal                                                                                                                       |
| Snapshots                | Versioned, explicitly refreshed; only the current snapshot data is retained, plus version metadata for display. Stale submissions are rejected with `snapshot-stale` and rebased by the builder. This supersedes the prototype's per-proposal historical awakening view |
| Closure semantics        | Open → closed → open by the owner; expired is derived (open and past `expires_at`) and revived only by Extend; anonymous visitors see a minimal page for closed and expired, and a generic page for replaced, deleted or unknown links                                  |
| Replace link (D14)       | `link_generation` increments; the old link resolves as unavailable                                                                                                                                                                                                      |
| Videos                   | Up to three optional YouTube references on requests and proposals, click-to-load (D16); proposal videos live in the envelope, outside `PublicTeam`                                                                                                                      |
| PublicTeam v1            | Unchanged. The proposal team is a valid `PublicTeam`; the short explanation is `strategyNotes`                                                                                                                                                                          |
| Character Build          | Reserved future extension only; no equipment fields, UI or constraints                                                                                                                                                                                                  |
| Navigation               | Requests is the fifth item; 320 px fit must be verified                                                                                                                                                                                                                 |
| Domain and routes        | `https://edenforge.vercel.app/r#r=<token>`, workspace `/requests`, APIs `/api/strategy-requests[/resolve]`, following `/s` and `/t`                                                                                                                                     |
| Limits                   | Title 120 (prototype); everything else provisional (plan §15)                                                                                                                                                                                                           |
| Prototype-only behavior  | Role selector, simulated sign-in, expire control, reset, embeds switch and shortcut panels are not implemented                                                                                                                                                          |
| Expiry (D11)             | The 90-day maximum is the maximum **future validity from the operation** (create, Extend, Reopen), not a total lifetime; a request may be extended repeatedly. Technical plan §3.1                                                                                      |
| Approvals                | Visual design approved by Alejandro; X1–X3 accepted (plan §16)                                                                                                                                                                                                          |
