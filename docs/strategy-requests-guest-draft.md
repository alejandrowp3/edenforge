# Strategy Requests: start a proposal before signing in

Status: superseded on 2026-12-28 by sending without an account (`strategy-requests-anonymous-ideas.md`). Characters picked before signing in are kept in the browser and follow the visitor into the account they sign in with. The rest of this design was not built. Raised by the Impeccable critique of Requests (F9, 2026-12-17) and approved by the founder as a design to write first.

## Problem

A helper who opens a shared link from a group must sign in before placing a single character. The helper came to help someone; the account gate is the first thing they meet and the builder is invisible until they pass it. Signing in is only needed for the one step that touches someone else's inbox: sending.

## Goal

Let a visitor read the request, open the builder and build a team with no account. Ask for the account at **Send**, and keep what they built through the sign-in redirect.

Not a goal: guest sending (that is the separate guest ideas design in `strategy-requests-anonymous-ideas.md`), editing proposals, or any change to who can read a proposal.

## What stays as it is

- Sending, editing and withdrawing still need an account and still run through the contributor commands. Nothing a guest does reaches the server.
- Proposals stay private to the requester and the author.
- The capability token stays in the URL fragment and never enters storage, a query string or a log.
- No account state is shared across accounts. A signed-in draft is stored under its account as today.

## Proposed behaviour

1. A visitor on `/r#r=<token>` sees "Build a team" next to the collection, instead of only "Sign in to contribute". The sticky bar says: you can build now, and sign in only when you send.
2. The builder opens with `account = null`. It works from the public snapshot, exactly as for a signed-in helper. The roster, formation strip, sidekicks, name and explanation work. Combat guidance and videos stay available because they are plain local state.
3. The footer action reads "Sign in to send" instead of "Send proposal". Pressing it opens the existing account dialog.
4. The draft is written to a **guest draft** record before the redirect, because OAuth leaves the page and memory is lost.
5. On return, the existing welcome flow (`readRequestWelcome`) finds the guest draft for this request and offers "Continue your draft". Choosing it moves the draft into the signed-in account's draft scope and deletes the guest record. Declining deletes it.

## The guest draft record

- Where: `localStorage`, key scoped by request id only (not by account), for example `edenforge.requests.guest-draft.<requestId>`.
- What: the same draft shape the builder already stores (slots, sidekicks, text, guidance, videos, snapshot version). Never the token, never an account id, never any collection data beyond form ids the requester already disclosed.
- Lifetime: 24 hours, and removed when the request is closed, expired or unavailable. A hard cap on size, as for account drafts.
- One record per request. Writing a draft for another request does not touch it.

## Risks and how the design answers them

| Risk                                                                     | Answer                                                                                                                                                                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A different account on a shared device adopts someone else's guest draft | Adoption is explicit ("Continue your draft"), shows what it contains, and the content is only form ids and text the visitor typed. No private data is in it.                              |
| The guest record leaks the capability                                    | It stores the request id only. A test asserts that no storage key or value contains the token.                                                                                            |
| Guest state weakens account isolation                                    | The guest scope is separate from every account scope and is read only by the "adopt" step. Account scopes are untouched. A test asserts a guest draft is never read as an account draft.  |
| The sign-in redirect loses the draft                                     | The draft is written before the dialog opens; the existing return marker already tells the page to resume. If storage is unavailable the builder says so, as it does today (`storageOk`). |
| Abuse: guests spamming the server                                        | Guests send nothing. No new endpoint.                                                                                                                                                     |

## Increments

1. **Builder without an account** (no server change). `account: string | null` through `ContributionBuilder`; commands disabled when null; footer action becomes "Sign in to send".
2. **Guest draft record and adoption.** Write, expiry, adopt-on-return, delete-on-decline.
3. **Public page entry and copy.** "Build a team" button, sticky bar copy, privacy page line about the local draft.

Each increment is independently deployable. 1 alone is already useful: a visitor can build and then sign in, losing the draft only if they reload.

## Tests

- Unit: guest draft read/write/expiry, adoption moves exactly one record, the record never contains the token or an account id.
- Browser: a guest builds a team, signs in through the mocked provider, returns, continues the draft, and the account scope then holds it while the guest key is gone; declining removes it; a second account never sees a guest draft without choosing it; a closed request clears it.
- Storage isolation in two browser contexts, as in the existing journeys.

## Decisions needed from the founder

- Is a 24 hour lifetime right?
- Should the builder show a one-line note to guests ("Your draft stays on this device until you sign in")?
- Should the privacy page list the guest draft? (Recommended: yes.)
