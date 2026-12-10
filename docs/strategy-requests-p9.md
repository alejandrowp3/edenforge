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
(`seen.ts`, `useSeenMarker` in `review-client.ts`):

- only after a read made while the reader is open (never from a cached row);
- never for a withdrawn proposal, and never for a revision already marked;
- once per proposal revision for the page's lifetime, so re-renders, remounts
  and focus refetches send nothing;
- a marker whose answer is lost is retried under the same identity while the
  receipt would replay it; a named refusal (quota, proposal moved) leaves the
  unread state as the server reports it;
- hidden and blocked proposals are marked like any other when opened, because
  the server's unread count includes them.

After a confirmed marker the proposals, the detail and the overview are read
again; the unread arithmetic stays the server's.

## Command lifecycle: the commandLanded correction

P5 decided an unresolved requester command had landed when the request
revision had moved past the one it expected. Moderation moves the same
revision, so a hide in another tab made a lost edit look saved. P9a replaces
that with `reconcileVerdict` (`reconcile.ts`), which returns:

- **committed** — the held command's receipt proves it;
- **absent** — the revision did not move, or the replay was refused with
  `revision-conflict`;
- **unattributed** — the revision moved but nothing ties it to this command
  (receipt window over, another recovery generation, another refusal).

"Reload the current state" therefore sends the held command once more, with
its original identity and exact bytes, but only when the revision moved, the
identity is inside its retry window and the recovery generation is unchanged.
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

- Unit: `tests/strategy-requests-p9a.test.ts` (the commandLanded regression
  reproduced against the 6959dcb logic, the verdicts, and the marker rules).
- Browser (mocked API, production build):
  `node tests/browser/run-strategy-contribution.mjs <port> --script=tests/browser/strategy-review-journey.mjs`.
  Screenshots and results go to `.playwright-cli/p9a/`, which is not
  committed. These are UI results against a fake service that follows the
  receipt contract, not server or database evidence.
