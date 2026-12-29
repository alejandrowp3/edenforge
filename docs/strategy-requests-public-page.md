# Strategy Requests — public request page (P6)

What P6 ships, how to run its evidence, and what that evidence does and does not cover. The approved technical plan
(`docs/strategy-requests-technical-plan.md`, §11, §13 and §22) remains the design; the requester and contributor
APIs are unchanged (`docs/strategy-requests-api.md`, `docs/strategy-requests-contributor-api.md`).

Strategy Requests stays disabled in Production. P6 adds a route and a policy; it activates nothing, implements no
contribution workflow (P7) and starts no performance measurement.

## The route

`/r` is a static shell. The capability lives only in the fragment, `/r#r=<32 base64url characters>`, so the server
never sees it. The page reads it, validates it client-side (`readRequestToken`: the exact shape and nothing after it),
and sends it in the body of one `POST /api/strategy-requests/resolve` (`credentials: omit`, `referrerPolicy:
no-referrer`, `cache: no-store`). The token is never written to a path, a query string, a storage key (except the
sign-in return below), a log line, an error message, an analytics call or a React Query key (keys are an opaque id per
link). Nothing about the response is stored: it lives in a `gcTime: 0` query and disappears with the page.

Headers on `/r`: `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow` (the same two as `/s` and `/t`),
plus the route-scoped CSP below. The resolver's own `private, no-store`, `no-referrer` and `noindex` are unchanged.

### Gates

The page does not decide any gate. The resolver does, and the page distinguishes its answers:

| Answer                                                               | Meaning                                                 | The visitor sees                                                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200 `open`                                                           | an open request                                         | the request, its disclosed collection and videos                                                                                                   |
| 200 `closed` / `expired`                                             | a state of a link that works                            | the title and one sentence, nothing else                                                                                                           |
| 404 `request-unavailable`, a body this build cannot read, a bad hash | missing, malformed, replaced, deleted, revoked, unknown | **one** page, "This request isn't available", byte-identical for every cause. It never says "closed": a request its author closed is its own state |
| 503 `strategy-requests-unavailable`                                  | the installation, not the link                          | "Requests are unavailable right now", which does not call the link bad                                                                             |
| 429, network failure, 5xx, unreadable body                           | recoverable                                             | a notice with Try again; nothing is known about the link                                                                                           |

A malformed or absent fragment never reaches the network. The parser refuses any body that carries more than the
public fields (a strict schema), so a server that ever leaked more would render as unavailable rather than leak.

**One resolver contract.** The answer is parsed with the single `publicRequestSchema` in `api.ts` and the token with the single
`readRequestToken` there; the page defines neither a second schema nor a second token pattern (a test guards this). The
schema was corrected in review: it typed `expiresAt` as a UTC `Z` timestamp, but `resolve_strategy_request` returns the
`timestamptz` inside `jsonb`, which PostgreSQL writes with a numeric offset and as many fractional digits as the value has
(`2027-01-08T12:34:56.789012+00:00`, `…56.78+00:00`, `…56+00:00`, `…-05:00`). With the original schema every open request
would have been shown as unavailable; the mocked suite could not have found it, the real-HTTP rehearsal did. Only
`publicRequestSchema` accepts an offset now. The requester command schemas keep their stricter UTC `expiresAt`
(tested), the public field boundary is unchanged (a body with any extra field is still refused), and nothing in the
database or in a requester mutation changes.

## States

All text is plain (React text nodes); there is no markup path from request fields.

- **Open.** Challenge (description, constraints), videos (the shared `VideoCard`), "Characters shared with you · N" with
  a legend (Awakening, Rarity, Points: **shown** or **unknown**), the snapshot version, expiry, and a sticky action bar.
  Only forms the requester shared as owned are listed; absence says nothing about ownership. An undisclosed value reads
  "unknown", never "no" or zero, while a disclosed zero reads "0 points". Forms missing from this build's catalog are
  shown as "Unknown form". Large collections are revealed 96 at a time ("Showing 192 of 632").
- **Closed / expired.** Title, state, one sentence and "Characters and videos are no longer shown." The catalog is not
  even requested (`enabled: open`), so no portrait or request-specific material is downloaded.
- **Unavailable / installation / loading / recoverable failure.** As in the table above. The loading state is a
  labelled status with skeletons; failures offer Try again.

Requester identity is not in the public response and is not shown.

## Guest and signed-in entry

- A guest can read an open request. Nothing is asked of them to read.
- The characters come first. A tap puts one in the team; the team strip (a panel beside them on a computer) leads to the
  way to send it. A guest sends it without an account when the request accepts that (the resolver says so in
  `acceptsGuests`, asked for with `guests: true`); otherwise they are asked to sign in, and what they picked is still
  there afterwards. A signed-in visitor goes on to the full builder. The rules for guests are in
  `docs/strategy-requests-anonymous-ideas.md`.
- **Sign-in return.** The way back is remembered in **this tab's session storage** only at the point of no return: when
  the visitor _chooses a provider_ in the account dialog (the page hands the dialog a one-shot callback that runs then and is
  forgotten if the dialog closes). A cancelled dialog therefore leaves nothing behind. The marker
  (`edenforge-request-return`) holds only the validated token and an instant; thirty minutes is a ceiling, not the rule.
  - **One-time consumption.** Sign-in always returns to the start page. There the account provider reads the marker,
    **clears it**, leaves a two-minute one-shot note (`edenforge-request-welcome`) and does a **full navigation**
    (`window.location.replace`) to `/r#r=<token>`. The request page reads the note once, removes it, and says "Welcome
    back" until dismissed; a reload says nothing more.
  - **Failed or abandoned attempts.** `src/instrumentation-client.ts` retires the marker on **every document load that
    is not the return** (`?auth=complete`), whether or not the page has an account provider. A failed authentication
    (`?auth=error`), a visitor who leaves for another page, a reload and a later visit all clear it, so a later, unrelated
    sign-in never reopens an abandoned request. An explicit retry from the request writes a new marker. An expired,
    tampered or unreadable marker is never followed and is consumed.
  - **Storage that is blocked or read-only.** `window.sessionStorage` can itself throw, so every access goes through
    `sessionStore()`, which returns a store that remembers nothing. The page tells the visitor _before_ they leave ("This
    browser won't let EdenForge remember this page… open the link again") and the sign-in lands on the start page.
  - **Team Sharing and Copy.** Their markers, keys and behavior are unchanged. When a live request marker exists it is by
    construction the freshest intent (it is written after the last page load and cleared by the next), so it goes first;
    otherwise the existing order (share, then copy) is untouched. An expired request marker never shadows a live copy
    marker, and loading a page retires only the request marker.
  - The capability is never in the callback URL or a query string, and this tab's session storage is the only place it is
    persisted client-side.
- Back on the page, a signed-in visitor sees "Welcome back… Nothing has been sent." **Returning does nothing else:** no
  contribution, no submission, no read of the collection.
- **Account and request lifecycle.** What the visitor started belongs to one account and one request and is **retired, not
  hidden**, when the account changes, the session ends or the request changes: the view is keyed by the capability (a different
  request is a different instance) and the started state is dropped the moment its account or request no longer matches.
  A → B → A, A → signed out → A, and request A → B → A all require a new explicit action, and unmounting discards it. This is
  exercised against the real `RenderBuilder` seam with an isolated test renderer (see Evidence).

### Handoff to the contextual builder (P7)

`src/features/strategy-requests/contribution-handoff.ts` is the entire contract. P7 supplies a `RenderBuilder`; the page
calls it only after the explicit action, with `{ account, token, request, exit }`:

- `account` — the signed-in account at the moment of the action; discard the draft if the session's account differs later.
- `token` — the capability, **in memory only**: usable only as the link capability of the P4 contributor command; never
  stored, logged, put in a URL path or query, or included in an error report.
- `request` — the resolved open request, including the disclosed snapshot and its version (`snapshot-stale` is the
  server's answer if it moves).
- `exit` — back to the request page.

Without a renderer the page says "Contributing isn't available yet", sends nothing and builds nothing. P6 deliberately
does not construct a draft, read a collection or submit.

## YouTube

Videos render through the shared `VideoCard` exactly as D-S2-1 requires; P6 changes nothing in it. Verified on the real
route: nothing is requested from YouTube, Google or any other host before Play (no thumbnail, no hint, no autoplay); the
iframe is built from the validated id and start only (`https://www.youtube-nocookie.com/embed/<id>?start=<n>`), with
`referrerpolicy="origin"`, `sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"`,
`allow="fullscreen"` and `loading="lazy"`; the page's own policy stays `no-referrer`; Close, unmount, navigating away and
switching to another request all remove the iframe and no video traffic follows; going back does not resume playback;
focus returns to Play; the external link is always present, rebuilt from the stored id and start, and opens with
`rel="noopener noreferrer"`. Consent is per card and per video (a different video or start needs a new Play).

### Parser correction (§22.2 item 9)

`parseYouTubeReference` now accepts `https://www.youtube-nocookie.com/embed/<id>` in addition to the bare
`youtube-nocookie.com` it already accepted, and nothing else changes: only `/embed/<id>` on that host, an 11-character id,
no port, userinfo, look-alike or other nocookie host (`m.`, `www2.`, `foo.`), no markup, and `music.youtube.com` stays
rejected. `tests/strategy-requests-p6-parser.test.ts` covers acceptance and 25+ rejections.

## CSP

`src/features/strategy-requests/csp.ts`, attached to `/r` only in `next.config.ts` (`/s`, `/t` and every other route keep
exactly what they had; a test asserts the whole header table):

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: [artwork origin]; font-src 'self' data:; connect-src 'self';
frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

It was measured in a browser against the production build, not guessed. Findings:

1. `'unsafe-inline'` is needed for `script-src` (the App Router writes inline bootstrap scripts) and `style-src`. The
   project has no nonce infrastructure and §22.1 asks for none unless P6 demonstrates it is necessary; it is not
   demonstrated here, so none is added.
2. **`'unsafe-eval'` is not needed, but only after one fix.** zod 4 probes `new Function` to enable its compiler, and a
   strict policy reports that caught probe as a violation (thousands per session). `src/instrumentation-client.ts` sets
   `jitless` for a document loaded at `/r` before any schema exists, which removes the probe. Only that document is
   affected, other routes are unchanged, and validation is identical (only the compiled fast path is skipped).
3. The policy still closes what matters for a page that holds a capability: no other frame, no outbound connection, no
   other image host, no plugin, no re-basing, no framing. The only extra image origin is a published artwork host, and only
   as a plain `https` origin.

**Document boundaries.** A CSP belongs to a _document_, and a Next.js client transition keeps the original document, so the
policy would be skipped on the way in and would follow the visitor on the way out. Nothing in the application navigates into
`/r` on the client (the only way in from the app is the sign-in return, a full navigation), and every way out of the page
is a plain anchor (`HardLink`: "Open EdenForge", "Build a team", "Open my collection"), so each crossing is a new document that
gets its own headers. Verified in the browser: entering `/r` from the start page receives the `/r` policy and is a new
document; leaving it serves a page with no request policy (and a foreign frame raises no violation there); Back and Forward
alternate correctly; a hash-only change keeps the same document and policy; a client-side transition into `/r` is shown to _not_
receive the policy (the premise), which is why a source test forbids one. Players are also removed on `pagehide` and on a
back/forward-cache restore (`pageshow` with `persisted`), so a page that comes back never shows or resumes a player; the
automation default disables that cache, so it is enabled for one Chromium check.

**Report-only first.** `EDENFORGE_REQUEST_CSP` is read at build time: unset or anything unrecognised is `report-only`
(`Content-Security-Policy-Report-Only`), `enforce` enables the same policy as `Content-Security-Policy`, `off` removes it.
The default stays report-only. Enforcement is a build-time flip for a later release **after** Preview shows zero unexpected
violations on the deployed route; the browser suite proves the same flows pass under both modes, and that enforcement blocks
a foreign frame and a foreign connection (negative control).

WebKit logs a console error for any report-only policy without a `report-uri` ("the policy will have no effect"). That is
the engine's rule, not a violation. P6 adds no report collector (a new endpoint is a new surface); Preview validation uses
the browser's own `securitypolicyviolation` event or the console, as this suite does.

## Evidence, and what kind it is

| Kind                       | What                                                                                                                                                                                                                                                                                      | Command                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Unit (no browser, no DB)   | token, resolver client, return storage, collection view model, CSP and headers, source guards, parser                                                                                                                                                                                     | `pnpm test`                                                   |
| **Mocked UI** (real route) | Playwright drives the **production build** of `/r`; the resolver, the session and the player host are fixtures in the browser. 758 checks per engine across all states, 320/390/768/1280/1440 px, light/dark, keyboard, reduced motion, sign-in and return, CSP report-only then enforced | `pnpm test:strategy-public`                                   |
| **Real HTTP**              | `next start` over a real disposable database (EdenForge-QA), real migrations 0000–0015, the shipped P3 service creating requests, the real resolver, real headers, feature on and feature off; 82 checks                                                                                  | `pnpm test:strategy-public-rehearsal` (needs `.env.p6.local`) |
| Real devices               | **none**                                                                                                                                                                                                                                                                                  | —                                                             |

The mocked suite opens no fixture route: no route exists for it, so there is nothing production-accessible to remove. It
blocks every request that is not same-origin except the exact embed URL, which is answered with a placeholder page, so no
real playback ever happens.

Engines (the suite grew with the review-round-2 scenarios): Chromium 159 and Firefox 159 pass on the report-only build
(831 and 828 checks at the final HEAD), Chromium also passes on the enforced build (832 at the previous step), and WebKit 27.2
(Playwright's WebKit, **not Safari**) passes 826 with three documented concessions: it does not Tab to links by default (link
order is not asserted there), it cancels in-flight requests with its own wording (treated as the page cancelling its own request),
and it refuses same-origin `?_rsc=` route prefetches on the application's other pages, which it reports as page errors (the only
page error tolerated; none comes from `/r`). Firefox and WebKit builds on this machine are older than the installed Playwright
expects, so they are driven through `executablePath` from the local cache; nothing was downloaded. Back/forward-cache restore was
not served from the cache in the automated run (the browser decided), so the `pageshow` path is covered by the source guard and
by the reload case, not by a restored page.

**Isolated seam.** `pnpm test:strategy-public-seam` mounts the real `PublicRequestPage` and `AccountProvider` in a generated,
git-ignored, development-only route with a stand-in builder (42 checks: handoff contents, A→B→A, A→signed out→A, request A→B→A,
unmount). `node tests/browser/verify-ui-lab-production-gate.mjs` builds with both generated routes on disk and proves both
answer 404 in production, with and without the switch.

### Evidence reused and evidence run at the final HEAD

Reused from the accepted round (same code paths, not repeated): the real-HTTP rehearsal over EdenForge-QA (82 checks; its
public-state screenshots; no database was created in round 2) and the first full cross-engine matrix at `33a921b`.
Run at the round-2 HEAD (`e1eef09` plus the test-script fixes recorded in the pull request): full unit suite, lint, typecheck,
formatting, the three engines on the report-only build, the Chromium enforced build, the seam, the production exclusion check
and the production build. Changes after the engine runs touched only test scripts (WebKit-specific tolerances and a polling loop)
and were re-run on WebKit, Chromium and Firefox.

What the suite asserts on every state: no horizontal scroll or element outside the viewport, every control named, touch
targets of at least 44 px below 1024 px (36 px from 1024 px), no console error or page error beyond the browser's own line
about a 404 the contract defines, no failed same-origin request, no external request, and zero CSP violations. On the open
page also: no iframe, hint, thumbnail or external image before Play; one POST whose URL carries no capability and whose body is the
token only; no `Referer`; no cookies on the anonymous call; no request, response, title or id in local or session
storage; the capability only in the fragment. On closed, expired and unavailable pages: no image, frame, video, list or
action; no catalog or portrait request; and no request-specific text in the document.

### Real-HTTP rehearsal

One disposable database on EdenForge-QA (branch `p6-public-disposable`, 0.25 CU, a few MB), migrated through the whole
journal, activation by the same fixture P3 uses, requests created by the shipped service. It proves, over the real route:
the exact public fields (and no requester identity) in the open response; `private, no-store`, `no-referrer` and
`noindex` on the real response; closed and expired answers of a status and a title only; replaced, deleted, unknown and
malformed capabilities rendering identical markup; the replacement link opening the same request; the feature-off server
answering 503 and rendering the installation page; and the real `/r` headers including the report-only policy. Managed Auth
is not configured there, so it neither signs in nor weakens anything. The branch and database are deleted afterwards.

## Not verified (remaining gates)

- **Real Safari (macOS and iOS), real Android and iOS devices**: playback, timestamp, fullscreen, touch targets. Playwright
  WebKit loaded the page but is not Safari and starts no media here (the player is a placeholder in every automated run).
- **Real YouTube**: an embedding-disabled video and a nonexistent id on an HTTPS Preview origin (§22.2 item 5); no
  third-party host is ever contacted by the suite.
- **Screen readers**: VoiceOver, TalkBack and NVDA. Automated checks cover names, roles, focus order and status
  announcements only.
- **A real Managed Auth sign-in**: the OAuth round trip is simulated in the browser (the provider's answer is a
  fixture); the real return to `/r` with a real session is untested.
- **CSP on the deployed Preview**: zero unexpected violations on the real Preview route in report-only before any
  enforcement, including Safari. Enforcement is therefore not enabled by default.
- The items §22.2 item 10 lists as unmeasured (consent screens in the EU, ad blockers, strict tracking protection, simultaneous
  players, PiP, DRM).
- Contrast ratios were not measured; colours come from the existing semantic tokens.

## Reproducing

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:strategy-public                     # builds twice (report-only, then enforced), Chromium
node tests/browser/run-strategy-public-page.mjs 3471 --engines=chromium,firefox,webkit --skip-enforce
pnpm test:strategy-public-seam                # the RenderBuilder seam, isolated renderer
node tests/browser/verify-ui-lab-production-gate.mjs
pnpm test:strategy-public-rehearsal 3481      # real HTTP; .env.p6.local holds the disposable branch's URLs,
                                              # EDENFORGE_QA_PROJECT_ID and EDENFORGE_P6_DISPOSABLE_COMPUTE; the root
                                              # database must carry the strategy-p6 marker (shared guard, PR #35)
```

Run the browser scripts only in a dedicated worktree: `next build` replaces `.next`. Screenshots and the rehearsal evidence
go to `.playwright-cli/p6/` (git-ignored, never committed). The rehearsal script refuses the original EdenForge and Lab
projects and every persistent endpoint through the shared `scripts/disposable-qa` guard (no parallel check), requires the
server's own attestation and this harness's marker, and only ever creates and drops its own `edenforge_p6_<hex>` database.
