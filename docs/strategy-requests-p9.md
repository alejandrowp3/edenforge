# Strategy Requests — P9a: requester review and moderation

P9a replaces the "Not in this increment" placeholder on the request detail with
the requester's review of the proposals they received. It uses the P4 review
endpoints as they are: no new API, no migration, no quota change.

## What the requester can do

- **List** the proposals of one request under **All**, **New** and **Hidden**
  (`GET /api/strategy-requests/[id]/proposals?filter=`). Each row shows the
  formation, the team name, the alias, the stable handle ("Contributor N") and
  the indicators New, Updated, Edited · rev N, Snapshot vN · earlier, Saved rev
  N, Updated since saved, Hidden and Blocked contributor. Withdrawn proposals
  never reach a row.
- **Read** one proposal at `/requests?r=<request>&proposal=<proposal>` with the
  reader shared with My contributions (`builder/proposal-reader.tsx`):
  formation, sidekicks, explanation, combat guidance and videos that load
  nothing from YouTube until their own Play.
- **Hide / Restore** a proposal and **Block / Unblock** a contributor, each
  behind a confirmation dialog that states the consequence. The aside lists
  blocked contributors with the aliases they were seen as.
- **Save to my teams** is not offered: it arrives with P9b.

No account identifier is read, shown or sent. A contributor is the per-request
handle plus the alias they chose; block and unblock name the handle only.

## Decisions

- **D-P9-01** — Saved copies are Cloud-only. _(P9b.)_
- **D-P9-02** — A hidden proposal, or one from a blocked contributor, cannot be
  newly saved; restore or unblock first. _(P9b.)_
- **D-P9-03** — Saving the same revision again returns the existing copy: no
  duplicates, and tombstones are preserved. _(P9b.)_
- **D-P9-04** — A withdrawn proposal disappears from the list and the reader
  and is never recovered from cache. The reader only trusts a read made while
  it is open; a proposal that is gone on that read is replaced by "This
  proposal is no longer available". The read contract has no withdrawn count,
  so no aggregate is shown; that is deferred.
- **D-P9-05** — "Updated since saved" appears when `revision > savedRevision`.
  The saved marker is historical evidence that a save happened, not proof that
  a copy still exists, and is worded as "Saved rev N".

D-P9-01..03 and the copy operation itself belong to P9b.

## Seen markers

A `seen` marker names the revision that was actually presented
(`seen.ts`, `seen-marker.ts`, `useSeenMarker` in `review-client.ts`):

- only after a read made while the reader is open (never from a cached row);
- never for a withdrawn proposal, and never for a revision already marked;
- only when the reads on screen authorize a command (the same decision as
  moderation, below), and under the generation they agree on. While they
  disagree, a refresh failed or one is still in flight, the proposal is shown
  but not marked;
- once per proposal revision, so re-renders, remounts and focus refetches send
  nothing. The entries live in the account's query cache
  (`strategySeenKey(account, generation)`), so they are dropped with
  everything else when the account changes or signs out
  (`clearStrategyAccount`). A store exists only for the generation in force
  (below), and an answer is applied only while its store and entry are still
  cached and its generation is still the one in force. A late answer from an
  account or generation that has been replaced records nothing, refreshes
  nothing and ends no session;
- a marker whose answer is lost is retried under the same identity while
  `strategy_marker_command` would still replay its receipt (24 hours); after
  that a new identity is safe, because the marker watermark is monotonic;
- `quota-exceeded`, `receipt-capacity` and `command-expired` are temporary:
  the revision is left unread as the server reports it, nothing is retried for
  five minutes, and opening the proposal again after that sends it again
  (a new identity after `command-expired`). There is no timer and no retry loop;
- a 401/403 ends the session through the account lifecycle; other named
  refusals (proposal moved or withdrawn) are final for that revision;
- hidden and blocked proposals are marked like any other when opened, because
  the server's unread count includes them.

After a confirmed marker the proposals, the detail and the overview are read
again; the unread arithmetic stays the server's.

### The generation in force (F41-6, reopened)

Knowing that the recovery generation changed and having reads coherent enough
to authorize a new command are different things, known at different moments.
The first retires an earlier generation's work; only the second authorizes
anything new. Until this correction a marker's ownership was tied to the
second: it compared its generation with the cached overview, and its store was
only removed when the next generation sent a marker of its own. After a
restore, with a fresh proposals read already answered in G2 but the overview
still the G1 copy, a late G1 answer still owned its entry — a 401 or 403 ended
the current session and a success refreshed the G2 screen.

`generation.ts` keeps, per account, the generation its reads have observed:

- every answer of an overview, proposals or contributors read is an
  observation. A cached copy never is;
- generations are opaque, so their order comes from the reads. A read sent
  after a generation was already known, and answered with another, names the
  later one (the service only moves forward). It becomes the generation in
  force at once and the earlier one is retired: its marker store is removed,
  and no store can be made for a generation that is not in force;
- a read that was already on its way cannot bring a retired generation back by
  arriving late. If it names a generation never seen, nothing can order the
  two: no generation is in force — everything is retired and nothing is sent —
  until a read sent afterwards settles it. Each generation heard of for the
  first time moves that point forward, so a read sent before it was heard of
  settles nothing (F43-2); answers naming generations already in contention
  do not move it;
- the entry is private to the account and dropped by `clearStrategyAccount`.

Moderation and marker authority (`review-context.ts`) additionally require the
reads on screen to agree with the generation in force. The observation never
authorizes anything by itself. Marker windows, deferrals, quotas and the
watermark rule are unchanged.

Requester commands, moderation included, follow the same rule (F43-1):

- a confirmation pinned to a generation that is no longer in force cannot be
  confirmed, whatever the overview on screen still says;
- `send` checks the generation in force at the moment of sending, for a new
  command, a retry and a replay alike. A retired command is not sent and is
  never rewritten for the new generation; a held one stays held;
- an answer that arrives after its generation was retired is not a success of
  the current state, does not end the session and is not taken as a refusal.
  The command is kept as unaccounted for under its own identity, and "Reload
  the current state" then reports it as unattributed without replaying it;
- a reconciliation whose overview read was answered in a generation that is
  not in force establishes nothing: the command stays held and the reload can
  be repeated. The replay itself is checked again just before it is sent.

The generation is asked again after every await and just before a result is
published (F43-3), because the reads a settlement starts can be the ones that
observe the change:

- a success, or a refusal that waited for a refresh, acknowledged in G1 is
  not published once that refresh has established another generation: the
  command is kept as unaccounted for. The one refusal still published is
  `stale-generation`: it is the server naming that very change;
- a reconciliation's replay answer, and the verdict itself after its final
  refresh, are checked the same way (`generationStanding`). With another
  generation definitely in force the verdict is `unattributed`, whatever the
  receipt said; with none in force nothing is concluded and the command stays
  held until a later read settles it.

A current-generation refusal, including a 401, is handled as before. Exact
retries and reconciliation inside one generation are unchanged.

The kinds of entry that hold one generation's work are listed in
`generationScoped`; P9b's held saves can join it instead of keeping a second
notion of the current generation.

## Command lifecycle: the commandLanded correction

P5 decided an unresolved requester command had landed when the request
revision had moved past the one it expected. Moderation moves the same
revision, so a hide in another tab made a lost edit look saved. P9a replaces
that with `reconcileVerdict` (`reconcile.ts`), which returns:

- **committed** — the held command's receipt proves it;
- **unconfirmed** — the revision did not move and the identity can still
  commit: the original may still be on its way, or it may have committed as a
  no-op (hide, restore, block, unblock and close commit a receipt without
  moving the revision when the target state already holds). The command stays
  held, nothing is sent, and the requester can retry the same attempt — same
  identity, same bytes — or check again later;
- **absent** — proven not to have committed: the replay was refused with
  `revision-conflict` (or, for create and delete, the list contradicts it after
  the identity expired). The requester is told to make the change again;
  nothing is reissued silently;
- **unattributed** — nothing ties the outcome to this command: another recovery
  generation (checked first), an identity past its 168-hour window — whether
  or not the revision moved, since an expired no-op may have succeeded without
  moving it — or an unknown replay answer. The identity is released and the
  requester is asked to check the current state.

Create and delete are read from the list: a listed create, or an unlisted
delete, is committed; otherwise they are unconfirmed inside the window and
absent after it.

"Reload the current state" therefore sends the held command once more, with
its original identity and exact bytes, but only when the revision moved, the
identity is inside its retry window and the recovery generation is unchanged.
While the expected revision still matches it never sends anything.
`strategy_request_command` looks the receipt up before it checks the expected
revision (`drizzle/0015`, receipt at the top of the function, revision check
last), so the replay returns the original result if the command ran and
`revision-conflict` if it did not: it cannot commit anything new. This is the
one place where a button that used to only read now sends a write, and it is
called out for review. A transport failure during the replay keeps the
command held.

Moderation runs through the requester's single command slot, so it is
serialized with the P3 lifecycle commands that share the expected revision,
keeps its identity across retries and is refused while an earlier command is
unresolved. Each dialog is pinned to its target, request revision and
recovery generation; if either moves while it is open the dialog says so and
cannot send.

## Moderation authority (R1 F41-3)

A moderation is offered only when the reads on screen agree
(`review-context.ts`): the proposals page or contributor roster that delivered
the target was read while the screen was open, is not a cached copy whose last
refresh failed, and carries the same request revision as the detail and the
same recovery generation as the overview (and, in the reader, as the other
list). A failed refresh of the overview or the detail, or a read of either
still in flight, also withholds authority. The dialog is pinned to that revision and generation, not to whatever
the detail says at the moment of the click. Otherwise the actions are disabled
and the screen says why: "Checking for the latest version" while reads are in
flight, or a warning with "Read it again" when a refresh failed or the reads
disagree. Pinned dialogs and held retries behave as before.

## UX-06 — request detail layout

The proposal list takes the place of the placeholder at the top of the main
column, above "The challenge"; the Blocked contributors card heads the aside.
The reader is its own screen with a sticky action bar ("From alias ·
Contributor N · private to you and them" + Hide/Restore + Block/Unblock), as
in the `07-requests-refinement` prototype, without its Save action.

## Quotas and P10

Requester commands, moderation included, share the requester budget of
10 per day; contributors have 20, markers 200. P9a changes none of them and
reports `quota-exceeded`, `receipt-capacity`, `command-expired` and similar
refusals honestly. For P10: a requester who moderates a busy request (a
handful of hides and a block) can exhaust the day's budget and then be unable
to edit or close their own request until tomorrow. P10 should consider a
separate moderation budget or a higher requester ceiling.

## Evidence

- Unit: `tests/strategy-requests-f41-6.test.ts` (the generation in force and
  marker ownership, with every answer delivered in a chosen order).
- Unit: `tests/strategy-requests-p9a.test.ts` (the commandLanded regression
  reproduced against the 6959dcb logic, the R1 premature release reproduced
  against the 4d1bc5d logic, the verdicts against a fake of the SQL contract,
  the marker rules and the moderation authority).
- Browser (mocked API, production build):
  `node tests/browser/run-strategy-contribution.mjs <port> --script=tests/browser/strategy-review-journey.mjs`.
  Screenshots and results go to `.playwright-cli/p9a/`, which is not
  committed. These are UI results against a fake service that follows the
  receipt contract, not server or database evidence.

# Strategy Requests — P9b: Save to my teams

The requester copies one proposal revision into their own Cloud teams. The copy is an independent team: later edits, withdrawal, hiding, blocking or deletion of the proposal never change it (D-P9-01..05, D15).

## Contract

`POST /api/teams` (Cloud teams route, unchanged gates) with a new operation:

```json
{
  "generation": "<uuid>",
  "commandId": "<uuidv7>",
  "operation": {
    "kind": "import-proposal",
    "requestId": "<uuid>",
    "proposalId": "<uuid>",
    "revision": 3,
    "confirmation": "<sha256, optional>"
  }
}
```

The client names a revision, never content. Acknowledgment: `{ generation, commandId, copy: "created" | "existing", teams: [{ teamId, revision }] }`. Refusals:

| Status | Code                            | Meaning                                                                                                                         |
| ------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 404    | `proposal-unavailable`          | Missing, another account's, another request's, the requester's own, hidden, blocked or withdrawn: indistinguishable on purpose. |
| 409    | `proposal-conflict`             | The proposal is not at that revision any more.                                                                                  |
| 409    | `copy-confirmation`             | A copy of this revision existed and was deleted. `{ confirmation }` is returned; sending it back makes one new copy.            |
| 409    | `team-capacity`                 | The library holds 50 teams.                                                                                                     |
| 409    | `proposal-unsupported`          | The envelope is a newer version than this build reads.                                                                          |
| 409    | `stale-generation`              | Recovery generation moved (restore).                                                                                            |
| 503    | `strategy-requests-unavailable` | Strategy Requests off, not activated or fenced.                                                                                 |

The operation additionally requires `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1`. No schema change, migration, grant or quota change.

## Authorization and serialization

`mutateTeams` already runs inside `withCollectionSession` (recovery fence lock 983042 shared, account lock, `edenforge.user_id`), checks the generation, takes the per-command lock and the receipt, then — for every non-edit operation — this account's library lock 983043. `import-proposal` runs after that lock:

1. **Recovery first.** A team of this account filed under the revision's origin is returned as `existing`, whatever has happened to the proposal since. This only returns what the account already owns; it authorizes nothing new.
2. **Authorization.** `savableProposal` (`src/server/strategy-requests/review.ts`) calls `strategyState` (READ COMMITTED, capability 4, activated) and reads the proposal in **one statement** under the runtime role's row policy: request owned by `strategy_actor()`, `request_id` matching, contributor not the owner (so the policy's author branch never applies and hidden rows stay invisible), and no block row. Then: `state='active'` and `revision` equal to the one asked for.
3. **Tombstone**, then **capacity**, then the insert with `origin`.

The runtime role has only column `SELECT` on proposals, so no row lock is taken and none is claimed. What holds instead: the authorization read is a single READ COMMITTED statement taken after the library lock. A withdrawal, revision, hide or block that commits before that statement is seen and refuses the copy; one that commits after it only has a read→write dependency from the copy (the copy read the old row; the other writer never reads anything the copy writes — teams, receipts, deletions). The history is therefore equivalent to the copy running first, at its read; the copy's serialization point is that statement. This is not atomicity with the proposal row, and the docs do not claim it: a copy authorized an instant before a withdrawal stays, which is D-P9-04's "a saved team is unaffected by any later change".

Concurrent saves of one revision by the same account serialize on lock 983043; the second finds the first's origin and answers `existing`.

## Origin, idempotency and tombstones

- Origin: `sha256(["strategy-proposal", requestId, proposalId, revision])` in the existing `teams.origin` column. The leading label keeps it apart from Guest-library copies (`[libraryId, teamId]`). A newer revision has a different origin and becomes its own independent copy.
- Same command again: the receipt replays the original answer. A different command for the same revision: `existing`, with the owner's current revision of that team (their edits are never overwritten).
- **Deletion (decision D-P9b-01):** deleting the copy records the existing tombstone (`team_deletions.origin`). Saving that revision again never brings it back silently: the server answers `copy-confirmation` with `sha256(["strategy-proposal-again", account, origin, ...deletedTeamIds])`, where `deletedTeamIds` are the ids of every tombstone of that origin, sorted, read under the library lock (R1 F42-2). A confirmation therefore answers only for the deletions the requester was shown: once the recreated copy is deleted too, an earlier confirmation no longer matches and a new decision is asked for. No new field or table: the tombstones' existing `team_id`s are the binding; the client shows "Save a new copy?" and only an explicit confirmation (a new command carrying it) makes a new team with a new id. The deleted team is not restored.
- Restore: the generation check refuses commands of the old generation (`stale-generation`); after a restore, teams and tombstones are whatever the backup holds, and the same rules apply to them.
- Capacity is the existing 50-team rule and the existing 7-day receipt window/limit.

## Copy and saved marker

The saved marker is the P9a `save` marker command (`strategy_marker_command`, 24-hour receipts, its own daily budget, monotonic `requester_saved_revision`). It is a **separate** command sent by the client only after a confirmed copy, for exactly the copied revision and with the reader's generation (`src/features/strategy-requests/save-client.ts`). Both commands are held in the account's query cache, per recovery generation (`strategySaveKey(account, generation)`), until their outcome is known, so a retry repeats the same identity.

**Server-side evidence (R1 F42-3).** `runReviewCommand` refuses a `save` marker with `409 copy-missing` unless this account holds a copy of that exact revision (`teams.origin`) or the tombstone its deletion left (`team_deletions.origin`). One statement reads both under the runtime role's existing RLS `SELECT`, so a copy deleted meanwhile is still found by its tombstone, and another account's rows are never visible. Historical markers, repair after deletion, repair after the proposal advances, receipts, quotas and monotonicity are those of `strategy_marker_command`, unchanged; `seen` markers are unaffected. No migration, grant or contract change.

**Ownership (R1 F42-1, R2 F42-5, integrated with P9a F41-6).** Saves use the account's one shared generation authority (`generation.ts`, #43); there is no save-specific authority. Only a read's own answer (overview, proposals or contributors) establishes a generation; a cached copy and a pinned target never do, and an older read cannot roll it back. Save work (`save-work`) is registered in `generationScoped`, so any observation of another generation, or of overlapping reads that disagree, removes every other generation's work at once, whether or not the rest of the screen has caught up. A target outside the generation in force (including while none is in force) gets no store: a stale dialog's Save, recreation confirmation, retry or Mark as saved sends nothing and reports "restored, read again", and it can neither recreate its store nor retire the current one. `clearStrategyAccount` drops authority and work alike. Before each further command a run checks that its store is still current and still holds its attempt: retired work may finish a request already on its way but never starts the marker, never refreshes another session's reads, and its result is not shown, remembered or allowed to expire a session. A G2 reader never joins a G1 run. "Mark as saved" (`markSave`) sends only the marker for a copy this store confirmed and never a copy. The refresh a confirmed save or marker repair starts is awaited, and ownership is checked again after it, before anything is published: its own reads may be what observes a new generation (integration review F42-8). A result is also asked again just before it is shown (`resultCurrent`: generation still in force, store still the account's). Showing a receipt remembers nothing; a team is remembered for Team Builder only when the requester chooses "Open in Team Builder" on a receipt that is still current, otherwise nothing is opened and the proposal is read again.

**Result-bound actions (integration review F42-7).** Try again, a recreation confirmation and Mark as saved answer the result on screen and carry it (`from`). Each requires that result's store, and for Try again and Mark as saved its exact attempt, to still be the account's. A store found again for the same generation (after an ambiguous read settled back, or in a new session after A→B→A) is a different one: the action sends nothing, mints no replacement command, and the requester decides afresh. Save and Save again stay new decisions answered by the server.

**Intents (R2 F42-6).** Save and Save again are new decisions: always a new command, which the server answers from the current copy state (the live copy as `existing`, or `copy-confirmation` once it was deleted). A recreation confirmation is a new command carrying it. Only Try again, after an unknown outcome, repeats the held command with the same identity and bytes. A held acknowledgment never answers a new decision, so a deleted team is never reported as saved.

| Case                                      | Behaviour                                                                                                                                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Copy refused before creation              | Reported by outcome; nothing written; no marker sent.                                                                                                                                                       |
| Copy committed, answer lost               | "Couldn’t confirm the save"; Try again replays the same command (receipt). After a reload a fresh command gets `existing`. No marker until confirmed.                                                       |
| Copy committed, marker failed             | "Saved, not marked": the copy is reported as saved, never as failed. "Mark as saved" resends only the marker (same identity if its outcome was unknown). Quota refusal: explained, no repair offered today. |
| Copy exists, marker missing (e.g. reload) | Saving again returns `existing` and sends the marker: the repair path.                                                                                                                                      |
| Proposal advances before repair           | The marker names the copied revision, so the watermark stops there and "Updated since saved" shows.                                                                                                         |
| Proposal withdrawn after copy             | The team stays; the reader shows the proposal as gone.                                                                                                                                                      |
| Copied team deleted                       | Tombstone → "Save a new copy?" (D-P9b-01).                                                                                                                                                                  |
| Generation changes mid-workflow           | `stale-generation` → "restored from a backup", read again; nothing written.                                                                                                                                 |

The marker never runs before a confirmed copy, so the watermark never names a revision that was not copied; a failed marker never repeats the copy; and the marker is never treated as proof a team exists (the reader still offers Save, which returns `existing`).

## UX

- Reader action bar: Hide and Block stay secondary; **Save to my teams** is the primary action, shown only with Cloud teams for the account, never for a hidden proposal or a blocked contributor's, and enabled only on a coherent, fresh read (P9a authority) with no moderation pending. "Save again" when the shown revision is the saved one.
- The dialog requires an explicit decision, says what is copied (formation, sidekicks, explanation) and what stays (guidance, videos), and that the destination is the requester's own Cloud teams. No Guest/device destination.
- Outcomes: Saved, Already saved, Saved-not-marked, Save a new copy (deleted before), library full, changed since opened, unavailable, restored, unconfirmed. "Open in Team Builder" opens the confirmed team.
- The dialog keeps the revision it was opened for, and what it says about it (name, guidance steps, videos) is captured when Save is chosen (R1 F42-4): a background read that moves the proposal on changes neither, and the server refuses the stale decision. Leaving the reader during a save does not cancel it, and opening Save again for that revision, in the same account and generation, joins it.

## P10 considerations (from the R2 visual review, non-blocking)

- A more compact mobile action bar.
- Block, a destructive action, should compete less with the primary Save.
- Qualify the dialog's "open the proposal any time to read them": guidance and videos stay readable only while the source proposal is accessible.

## Evidence (P9b)

- Unit: `tests/strategy-requests-p9b.test.ts` (contract, D15, origin separation, client retries/outcomes/marker ordering).
- Real database: `tests/strategy-requests-p9b.integration.ts` (`pnpm test:strategy-p9b`), on a throwaway database in a disposable QA branch with the P4 harness attestation. Covers authorization, cross-account/wrong-request, exact revision, generation, hidden/blocked/withdrawn, concurrent saves, owner edits, new revision, tombstone and confirmation, capacity, marker, and races with withdraw/revise/hide at the serialization point plus free-running copy-vs-withdraw. Ran green on branch `p9b-disposable-2026-12-10` (since deleted). The R1 additions (F42-2 confirmation binding, concurrent confirmations, replay; F42-3 marker evidence) need a new disposable branch, which needs separate approval.
- Browser (mocked API): `tests/browser/strategy-save-journey.mjs`.
