# Strategy Requests: teams without an account

Status: **built on 2026-12-28** (migration `0017_guest_proposals`). It changes the sign-in rule recorded in
`docs/strategy-requests-technical-plan.md` ("no write without a session"). The text below is the proposal of 2026-12-17; where
it differs, this section is what the application does.

- **The page.** `/r` starts with the characters: tapping them builds a team, and "Send team" sends it. Nobody has to sign in.
  Pressing a position of the team holds it, and the next press moves that character, replaces them or takes them out.
  Signing in adds videos, combat guidance and Sidekicks.
- **On by default**, for new and existing requests ("Accept teams without an account", in the new-request form and on the
  request). Turning it off refuses new guest teams and changes; taking one back always works.
- **Identity.** `guest_` plus the SHA-256 of a random secret kept in the browser, one per request. A guest is an ordinary
  contributor with that identity, so receipts, revisions, blocks, withdrawal and recovery are the existing ones.
- **What it carries.** Characters, what each one is equipped with (optional: weapon, armor, badges, Grastas and their ores)
  and one explanation; the service drops anything else the full contract allows, notes on the gear included. Links are
  refused by the service; videos and guidance also by the database. "Start from it" brings the requester's own gear along.
- **Limits** (`edenforge.strategy_guest_guard`): one team per guest and request; 20 guest teams at a time per request (hidden,
  blocked and withdrawn ones free their place, and accounts keep their own 40); 40 new guest teams a day per request, whatever
  became of them; 200 a day in total, answered with its own code (`guests-paused`).
- **Protecting a request is not rationed with the rest.** Hiding, restoring, blocking, unblocking, closing, deleting and
  turning guests off count against the 200 markers a day, not the ten changes.
- **Automated senders.** Vercel BotID (Basic) on `POST /api/strategy-requests/guest`, instead of Turnstile: no account, no keys
  and no Content-Security-Policy change. It only exists on Vercel, so a production build anywhere else refuses guest teams;
  only `next dev` skips it. If no verdict arrives in five seconds, the team is refused. A per-minute limit per address (per
  /64 for IPv6) runs in memory; taking a team back has its own, wider one. No Firewall rule was added.
- **One browser is one guest.** All tabs share the secret. A tab that finds a team or a change it did not know about says so
  before replacing it.
- **Order of release.** Apply 0017 first, then deploy. The previous client keeps working with the new schema. A requester's tab
  left open across the deploy has to be reloaded, and a backup taken after 0017 has to be made and read by this version.

## Why

A request is shared in groups (Facebook, Discord, Reddit) where most readers will never create an account for one
suggestion. Today a reader can look at the collection without an account, but has to sign in before proposing. The founder
decided to allow quick ideas without an account, with abuse protection.

## What a guest idea is

The same proposal payload as today (formation, Sidekicks, "why this team", optional guidance), submitted without a session.

- **Plain text only.** No videos and no links in a guest idea: they are the main spam and tracking vector. A signed-in
  proposal keeps both.
- **Identity.** The browser makes a random secret and keeps it on the device; the server stores only its digest. That lets the
  same guest edit or withdraw their idea, and lets the requester block that guest. Clearing the browser loses the right to
  edit, nothing else. The public handle is generated (`Guest 4F2A`), never typed text.
- **Visible to the requester only**, as today, and clearly labelled "Guest idea", in its own group below signed-in
  proposals, so it cannot bury them.
- **Off by default, per request.** The requester turns on "Accept ideas without an account" when creating or editing the
  request. Closing the request stops guest ideas like any other proposal.

## Abuse protection, in layers

1. **Requester control.** The toggle above, a hard cap of guest ideas per request (proposal: 20 open), and the existing hide
   and block actions.
2. **Server rules, in the database function** (so a direct API call gets the same limits as the UI): one open guest idea per
   guest secret per request, a small payload ceiling, a per-request submission rate, and a global daily budget for guest
   ideas. These need no third party.
3. **Per-address rate limit** at the platform edge (Vercel Firewall rate limiting on the guest endpoint). The address is used
   only by the firewall; the application stores nothing derived from it.
4. **A challenge** on submit, so a script cannot post. Options:
   - **Cloudflare Turnstile**: free, no puzzles for most people, privacy-oriented. Costs: a Cloudflare account (the
     founder's), a public site key and a secret key as environment variables, and a Content-Security-Policy change
     (script and frame from `challenges.cloudflare.com`). The privacy page and the CSP sweep tests must be updated.
   - **Proof of work in the browser**: no third party and no CSP change, but weaker against someone willing to spend
     compute, and it slows low-end phones.

Recommendation: layers 1 and 2 first (they are the cheapest and the ones an attacker cannot skip), the firewall rule as a
backstop, and Turnstile as the challenge. Add nothing that stores a person's address or fingerprint.

## What it needs

- A migration (guest identity table or column, the toggle, a new submit function, quotas) and tests that run in GitHub
  Actions with the database tests. The owner's PC has no Docker, so none of it can be exercised locally.
- Policy updates: the privacy page (third-party challenge, guest secret kept on the device) and the cookie and storage
  list.
- UI: the toggle in the new-request form, a guest path on the public page ("Share an idea" next to "Sign in to
  contribute"), the guest group in the requester's review.
- Changes that touch production settings (the firewall rule, the Turnstile keys, the CSP) happen only with the owner's
  explicit approval, one at a time.

## Decisions

Decided by the founder on 2026-12-17:

1. **Cloudflare Turnstile** is the challenge on submit.
2. Guest ideas are **off by default**, per request.
3. Guest ideas are **plain text only** (no videos, no links, no guidance steps).

Still open, to be answered when the build reaches them:

4. The CSP change for Turnstile (`challenges.cloudflare.com`) is not yet approved. The challenge must work with the CSP sweep tests
   passing, so the allowance is as narrow as Turnstile permits.
5. The Cloudflare account, site key and secret key are the founder's to create. Until both keys exist as environment variables,
   the toggle stays unavailable and the guest path is never shown (fail closed).
6. The cap per request (20 open guest ideas) is a starting guess, not a measurement.
