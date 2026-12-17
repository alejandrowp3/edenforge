# Strategy Requests: ideas without an account (proposal)

Status: **decided, not built.** It changes the sign-in rule recorded in `docs/strategy-requests-technical-plan.md` ("no write
without a session"). Founder decisions of 2026-12-17 are at the end; the CSP change and the Cloudflare keys still need the
founder's explicit go-ahead when the build reaches them.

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
