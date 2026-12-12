# Strategy Requests P10-A — release hardening and integrated verification

P10-A hardens the release and verifies the integrated product. It ships no feature and changes no environment. P10-B covers the rehearsals and P10-C the authorized staged Production release.

- **Baseline:** `main` at `95aa0d6b1328e3a69a6c75f71dd98ea9c07767b4` (tree `e0f3a48`), the P9b merge.
- **Candidate:** the head of `feat/p10a-release-hardening`. Product commits by review round:
  - **R1 product candidate:** `9b18cff` (product code from `3891b5e` and `59a1ce7`).
  - **R2 evidence:** `b83bf0c`, a test-only commit; the real-environment runs in §11 ran on R1 product code.
  - **R3 (this round):** F44-3, a client-only change to `commands.ts` and `save-client.ts` (§12). No server, schema or route code changed after `9b18cff`, so the real-database evidence of §11 still applies to the server; the client change is covered by the unit and browser runs in §12.
- **Production, read-only on 2026-12-10, unchanged since:**
  - Live deployment: `dpl_H3TSvB2xUjk5drSE4UsZWzWYa3yB`, which is R2.0 at `ca650d3`.
  - Latest Production build: the Git build for `95aa0d6`, CANCELED by the Ignored Build Step.
  - Strategy Requests flag: `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT` is absent from every Production variable.
  - Firewall: two custom rules, `Resolve share links` (enabled) and `Release 2.0 write pause` (disabled).
  - Nothing was created, changed or published in Vercel or Neon.

Vocabulary used throughout:

- **PASS** means the check was run here, on the stated SHA.
- **Historical** means evidence recorded earlier, with the SHA it was recorded on.
- **BLOCKED** means the check needs an environment this task is not authorized to use; the exact requirement is given.
- **NOT RUN** means the check was deliberately not run.
- **Mocked** suites drive a production build with API fixtures in the browser.
- **Real** suites use a real database or real Auth.

## 1. Release-gate inventory

| Gate                                                                                                                            | Existing evidence (SHA)                                                                     | Missing                                                                       | Environment                                               | Status (R3 candidate)                                                                                                                                                 | Blocking      |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Static checks (typecheck, lint, unit, catalog, build)                                                                           | every increment                                                                             | —                                                                             | local                                                     | §2 **PASS**                                                                                                                                                           | yes           |
| P5 requester lab (mocked)                                                                                                       | 571 at `92cad94`                                                                            | —                                                                             | local                                                     | **PASS** 571/571                                                                                                                                                      | yes           |
| P6 public page (mocked, both CSP modes)                                                                                         | 758/engine at P6                                                                            | —                                                                             | local                                                     | **PASS** report-only Chromium 833, Firefox 830, WebKit 828; enforced Chromium 833; seam 42                                                                            | yes           |
| P6 real HTTP rehearsal (`test:strategy-public-rehearsal`)                                                                       | 82 at P6                                                                                    | rerun                                                                         | disposable QA branch                                      | **PASS** 82/82 on the disposable branch (§11)                                                                                                                         | yes           |
| P7 + P8-B journeys (mocked)                                                                                                     | 447 at P8-B                                                                                 | —                                                                             | local                                                     | **PASS** 554/554 in each CSP mode                                                                                                                                     | yes           |
| P8-A UI lab (mocked)                                                                                                            | 117 subset at P8-B                                                                          | —                                                                             | local                                                     | **PASS** 912/912                                                                                                                                                      | yes           |
| P9a journey (mocked)                                                                                                            | 460 at `92cad94`                                                                            | —                                                                             | local                                                     | **PASS** 545/545 in each CSP mode (adds perf, F44-1, CSP)                                                                                                             | yes           |
| P9b journey (mocked)                                                                                                            | 348 at `1181708`                                                                            | —                                                                             | local                                                     | **PASS** 370/370 in each CSP mode                                                                                                                                     | yes           |
| CSP sweep, every document (Guest)                                                                                               | new in R1                                                                                   | —                                                                             | local `next start`                                        | **PASS** 40/40 in each CSP mode                                                                                                                                       | yes           |
| F44-1 command identity under edge refusals                                                                                      | new in R1; accepted in R2                                                                   | —                                                                             | unit + P9a                                                | **PASS** (before: 6 of 7 unit cases failed, browser scenario failed)                                                                                                  | yes           |
| F44-3 ambiguous non-API failures keep the identity                                                                              | R3; live edge answer captured in R4                                                         | —                                                                             | unit + P9a, P7, P9b journeys; disposable firewall project | **PASS** (§12); the live 429 is classified as an edge refusal (§13)                                                                                                   | yes           |
| Real-DB Strategy Requests suites (`test:strategy-p3`, `-p4`, `-p9b`, `-recovery`, `-http`)                                      | R2 on `9b18cff` product code (`b83bf0c`)                                                    | —                                                                             | disposable QA branch                                      | **PASS** (§11); accepted in review R2                                                                                                                                 | yes           |
| Operator takedown (`test:strategy-takedown`)                                                                                    | R2 11/11; R4 11/11 with the serial race assertion                                           | the takedown-tombstone recovery rehearsal (B5, P10-B)                         | disposable QA branch                                      | **PASS** (§11, §13)                                                                                                                                                   | yes           |
| Cloud Collection, sharing API, deletion (`test:db`, `test:cloud-api`, `test:sharing-api`, `test:deletion`, `test:sharing-copy`) | R2 on S4, report-only CSP                                                                   | S3/S4A and historical legs (B1); v1 `test:recovery`                           | disposable branch                                         | **PASS** on S4 (§11); **B1 open**                                                                                                                                     | yes           |
| **Cloud Team Builder browser suites** (`cloud-workspace-*`, `team-sharing-flows/states`, `run.mjs`)                             | R2 (P10-A); PR #45 at `4165507` (5 restored suites, real Auth); integrated into P10-A in R4 | integrated run on the combined candidate in the next authorized rehearsal     | development Auth + database                               | **PASS**: `team-sharing` 2/2 and the R2 runs; `progression-and-privacy` and the four `cloud-workspace-*` 5/5 at `4165507` (accepted independently)                    | yes           |
| Guest Team Builder browser suites                                                                                               | earlier releases                                                                            | —                                                                             | local `next start`                                        | **PASS** 7/7 in each CSP mode (`signed-in-synthetic` needs an Auth-configured build, §3)                                                                              | yes           |
| Security review                                                                                                                 | P3–P9 reviews; R1–R4                                                                        | —                                                                             | branch Preview with disposable Auth and DB                | §4: F-P10A-1, F44-1, F44-3 fixed; enforced CSP on a Preview with real Auth **PASS** (§13)                                                                             | yes           |
| Firewall rule (combined resolver, §5)                                                                                           | R4: two rules rehearsed alone; combined rule rehearsed on the disposable project            | refused requests spend no DB quota (needs a real DB); live preparation (FW-p) | disposable Vercel project (deleted), then Production      | **PASS** for the combined rule: OR matching, shared per-IP counter, live 429 contract, rollback (§13). Residual risk: no edge limit on the other Strategy routes (§5) | yes (P10-B/C) |
| Accessibility and UX                                                                                                            | P5–P9b journeys                                                                             | real devices                                                                  | local                                                     | §7, no blocker                                                                                                                                                        | no            |
| Performance                                                                                                                     | S1a; S1b (P2 baseline, historical)                                                          | candidate DB latency, concurrency, receipts, growth (§8)                      | local; branch                                             | §8: no CPU regression; `measure:storage` **PASS**; candidate DB performance **unverified**                                                                            | no            |
| §12 gates, rollback, recovery v4, keyring, custody, cut issuance                                                                | P2a/P2b; 2.0 release                                                                        | classified rehearsals and live steps                                          | §9                                                        | §9                                                                                                                                                                    | yes           |

## 2. Integrated regression baseline

The commands were discovered from `package.json` and the harness headers, and run one at a time in an isolated worktree. "R1" is the candidate with the R1 corrections; the browser suites were run against a report-only build and an enforced build (`EDENFORGE_REQUEST_CSP=enforce`).

| Check                         | Command                                                       | Baseline `95aa0d6`       | R0 `462f22a` | R1 candidate                          |
| ----------------------------- | ------------------------------------------------------------- | ------------------------ | ------------ | ------------------------------------- |
| Typecheck, catalog, build     | `pnpm typecheck`, `catalog:verify`, `build`                   | PASS                     | PASS         | PASS                                  |
| Lint                          | `pnpm lint`                                                   | 0 errors, 2 old warnings | same         | same                                  |
| Unit                          | `pnpm test`                                                   | 367/367                  | 369/369      | 377/377                               |
| P5 requester lab              | `node tests/browser/run-requester-lab.mjs`                    | 571/571                  | —            | 571/571                               |
| P6 public page                | `pnpm test:strategy-public --engines=chromium,firefox,webkit` | 831 + 831 (Chromium)     | —            | 833/830/828 report-only, 833 enforced |
| P6 seam                       | `pnpm test:strategy-public-seam`                              | 42/42                    | —            | 42/42                                 |
| P7 + P8-B                     | `node tests/browser/run-strategy-contribution.mjs`            | 502/502                  | —            | 554/554 × 2 modes                     |
| P8-A UI lab                   | `node tests/browser/run-strategy-ui-lab.mjs`                  | 912/912                  | —            | 912/912                               |
| P9a                           | `… --script=tests/browser/strategy-review-journey.mjs`        | 460/460                  | 466/466      | 545/545 × 2 modes                     |
| P9b                           | `… --script=tests/browser/strategy-save-journey.mjs`          | 348/348                  | 348/348      | 370/370 × 2 modes                     |
| CSP sweep                     | `node tests/browser/csp-sweep.mjs <origin> <mode>`            | —                        | —            | 40/40 × 2 modes                       |
| Guest Team Builder (7 suites) | `playwright-cli run-code`                                     | —                        | 6/7          | 7/7 × 2 modes                         |

The suites that grew in R1 (P7/P8-B, P9a, P9b) gained the CSP-violation checks and the F44-1 and CSP scenarios; no earlier check was removed. Logs: `.playwright-cli/p10a/r1/gates/`, `rerun/`, `rerun2/`.

**Harness correction found in R1.** Playwright evaluates scripts with `eval` allowed (`allowUnsafeEvalBlockedByCSP`), and a script appended synchronously inside `page.evaluate` inherits that. The first enforced run therefore reported `eval` as allowed. The probe now runs in a later task. Under the enforced build it is refused, and under report-only it is allowed (`.playwright-cli/p10a/r1/eval-probe*.mjs`).

The Collection import, export and sharing flows, Guest Collection, Guest Team Builder and Team Sharing resolution are covered by the unit suite and by the mocked and Guest browser suites above. Their **real-environment** coverage belongs to the blocked rows in §1 and §3.

## 3. Cloud Team Builder and existing features

**Guest Team Builder** (`node tests/browser/serve-guest.mjs`, `playwright-cli run-code`, synthetic `localStorage`, candidate build):

- **PASS:** `concurrency-recovery`, `keyboard-sidekicks-library`, `navigation-isolation`, `responsive-sheets`, `skip-link`, `preview-smoke`.
- **`team-builder-signed-in-synthetic`: not stale; it needs Auth in the build (R1).**
  - **Investigation:** with no Managed Auth variables, `src/app/(codex)/layout.tsx` mounts no `AccountProvider`. Every session is then a Guest, and the script's fabricated `/api/auth/session` is never read. Screenshot: `.playwright-cli/p10a/r1/stale-signed-in.png`, showing "Ownership source: Guest collection on this device."
  - **Result with an Auth-configured build:** built with synthetic, unreachable Auth values (`NEON_AUTH_BASE_URL=https://p10a-synthetic.neon.tech`, a dummy cookie secret, the local origin), the unchanged suite passes every step:
    - signed in as A: ownership unknown;
    - switched to B: no leak from A or from the guest collection;
    - expired session;
    - fresh guest load;
    - no Collection requests, and the stored bytes are unchanged.
    - Log: `.playwright-cli/p10a/r1/stale-synthetic-auth.log`.
  - **What changed:** the script's header now states this build precondition. Its coverage is unchanged, and it runs in the R1 gates under both CSP modes.
  - **Not covered here:** real Cloud Team Builder ownership, which remains a real-environment gate (below).

**Cloud Team Builder, real environment: run in R2, see §11.** This is a mandatory release gate. It covers Cloud Collection, Cloud Team Builder, account switching and sign-out, ownership and team edits, Team Sharing publish, resolve, revoke and copy, and the failed OAuth callback. It was not run, and no mocked suite stands in for it.

- **What the suites need:** a candidate built with development Managed Auth (`tests/browser/serve.mjs --build` or `serve-sharing.mjs --build`), synthetic accounts from `prepare-sessions.mjs`, and a database.
- **What the local files point at:** `.env.auth-development.local` and `.env.neon-development.local` point at the original EdenForge project's development endpoint. This task is not authorized to use that project.
- **What the authorized lab has:** EdenForge-QA (`rapid-dream-09531232`) has only its `main` branch and no Managed Auth.
- **O2 (R1):** isolated development Managed Auth on a disposable EdenForge-QA branch with synthetic accounts. The consolidated authorization request is in §10.

## 4. Security review

The Strategy Requests code was reviewed against the approved contracts (technical plan §§2, 4, 6–8, 11, the API documents and D-S2-1). Reviewer: a read-only subagent with file and line evidence, then verified here.

| Area                                              | Result                                                                                                                                                                                                                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public token handling                             | OK. The token appears only in the fragment and the POST body. The resolver client uses no credentials, `no-referrer` and `no-store`. Unknown, replaced, deleted and deleted-owner links get identical 404 parity; closed and expired return the title only. |
| Authorization and isolation                       | OK. Every handler checks the flag first (503). Sessions are verified fresh. The account comes from the session and is pinned by `X-EdenForge-Account`. Origin is checked on writes. Owner reads are scoped by RLS.                                          |
| Hide, block, withdraw, close, expire, replace     | OK. Statuses never separate hide from block. As already accepted in plan §7, a blocked author can infer the block from `not-accepting` on a write.                                                                                                          |
| Revision, generation, idempotency, receipt expiry | OK. The generation is checked on every write route. Every requester kind except create carries the expected revision. `commandId` is a UUIDv7, and the database checks replay, `command-conflict` and `command-expired`.                                    |
| Body limits and envelope version                  | OK. Every POST goes through `readBoundedJson` (byte cap before parsing, content type). The envelope `version: 1` is a literal and the schemas are strict.                                                                                                   |
| Errors and caching                                | OK. Responses are `private, no-store`, `no-referrer` and `noindex`. Unknown errors become a generic 500 `unexpected`; database messages only reach the client through a whitelist.                                                                          |
| Logs and telemetry                                | OK. There are two constant `console.warn` lines and no telemetry on these paths.                                                                                                                                                                            |
| YouTube                                           | OK. Hosts are allow-listed and the id is checked. The URL is rebuilt from id and start. No iframe exists before Play. The iframe has `sandbox`, `referrerpolicy="origin"` and `youtube-nocookie`.                                                           |
| Account deletion                                  | OK. All eight Strategy Requests tables are purged, request tombstones are written and the result is verified.                                                                                                                                               |
| **CSP coverage**                                  | **F-P10A-1: implemented in R1 (O3 option a).** One policy for every application document, report-only by default. See below.                                                                                                                                |
| **Command identity under edge refusals**          | **F-P10A-2 / F44-1: fixed in R1.** A body-less refusal of a replayed command no longer proves the earlier attempt failed. See below.                                                                                                                        |
| Quotas                                            | Unchanged. The P9a note on moderation exhausting the requester's daily budget remains a product question for the owner.                                                                                                                                     |

**F-P10A-1 (R1): one Content Security Policy for every application document.**

- **Finding (P10-A):** the route-scoped policy covered `/r` but not `/requests` or My contributions, which render players since P8/P9. A CSP belongs to the document, and those readers are reached by client transitions from the shell, so only a whole-application policy protects them.
- **Owner direction O3 (R1):** option (a), report-only first, then enforce. This amends D-S2-1's "no global CSP": the policy now covers every document.
- **What changed:**
  - `next.config.ts` attaches the existing `requestCsp` header to `documentCspSource` = `/:path((?!api/|_next/).*)`, every page, and no longer to `/r` alone. API responses and static assets carry no policy.
  - `/s`, `/t` and `/r` keep their own `Referrer-Policy` and `X-Robots-Tag`.
  - `src/instrumentation-client.ts` sets zod `config({ jitless: true })` for the whole application, unconditionally, so an enforced policy without `'unsafe-eval'` raises no violation on any route.
  - The policy text is unchanged. It was not weakened to pass the tests.
  - The mode is still a build-time switch: `EDENFORGE_REQUEST_CSP` unset gives report-only, `enforce` enforces, `off` drops the header.
- **Policy:**

  ```
  default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: <artwork origin>; font-src 'self' data:; connect-src 'self';
  frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self';
  form-action 'self'; frame-ancestors 'none'
  ```

- **Cost of jitless zod everywhere.** These are p50 figures from `pnpm measure:benchmarks`, JIT against jitless. The full table is in `.playwright-cli/p10a/r1/jit/table.md`.
  - Snapshot parse at 2,500 forms: 2.03 → 2.27 ms.
  - `snapshotCollectionAvailability` at 2,500 forms: 2.33 → 3.46 ms.
  - Envelope parse, detailed: 262 → 283 µs.
  - All of these stay within one frame and within the S1a records.
- **Verification on the candidate.** Each item was run with a report-only build and again with an enforced build:
  - **P6 public page:**
    - report-only: Chromium 833/833, Firefox 830/830, WebKit 828/828;
    - enforced: Chromium 833/833;
    - this suite now asserts the same policy on `/s`, `/t`, `/`, `/teams` and `/requests`, no policy on an API response, and the policy across a client transition into `/r`.
  - **P9a `csp` scenario:**
    - headers on six routes;
    - a client transition from `/` into the requester reader;
    - no YouTube request before Play, and only `youtube-nocookie` after Play;
    - negative controls: a foreign frame and a foreign `fetch` are refused;
    - leaving the reader removes the player;
    - `eval` from a page script is refused only when enforced;
    - no violation reports.
  - **CSP-checked journeys:** P7/P8-B 554/554 and P9b 370/370 (Strategy Requests on), plus P9a 545/545 (§2). Every journey's `finish` now also checks for CSP violations.
  - **Guest sweep** (`tests/browser/csp-sweep.mjs`):
    - `/`, `/teams`, `/requests`, `/s`, `/t`, `/r`, `/r#r=<bad token>` and `/?auth=error`, at 1280 light and at 390 dark;
    - client navigation through the shell, and theme changes;
    - no violation, console error, page error or external request.
  - **Team Builder (Guest):** the seven Guest Team Builder suites pass under both modes.
- **Not verified here:**
  - **Enforced policy on a Preview deployment: BLOCKED** (gate 6 of §12). It needs `EDENFORGE_REQUEST_CSP=enforce` on a branch Preview build. No Vercel variable was changed.
  - **Signed-in real Auth flows under the policy:** sign-in redirect, OAuth callback, Cloud Collection, Cloud Team Builder and Team Sharing copy. These need the real-environment run (O2). Mocked sign-in states are covered.
  - **Real Safari, iOS and assistive technology: NOT RUN.** WebKit-engine Playwright is not Safari.
- **Rollback:** build with `EDENFORGE_REQUEST_CSP=off`, or revert the one `next.config.ts` rule.

**F-P10A-2 / F44-1 (R1, HIGH): an edge refusal of a retry no longer releases an uncertain command.**

- **Defect at `462f22a`:** F-P10A-2 mapped every body-less 429 to the definite refusal `rate-limited`. Take a command whose first attempt commits but whose response is lost. If its retry is refused at the edge, the client concluded that the command had failed and released the held identity. The next action then minted a new command id. The edge never ran the retry, so the refusal says nothing about the first attempt.
- **Fix: one rule, no new architecture.**
  - Every API refusal is JSON `{ error }`. A non-OK response without that body is a **transport refusal**: edge, proxy or network, of any status (`readCommandFailure`, `commands.ts`).
  - **First attempt:** a transport refusal is the honest answer. The command never ran, so it is refused with `rate-limited` and the user is told to wait a minute.
  - **Replay of a held identity:** a transport refusal is **uncertain**. The exact identity stays held, with its receipt window, generation and account. The user reads "Too many attempts. Your earlier attempt is still unconfirmed; try again in a minute." The next attempt replays the same command id.
  - The API's own 429s (`quota-exceeded`, `receipt-capacity`, and `rate-limited` from the resolvers) carry JSON bodies and stay definite. Not every 429 is treated as coming from the edge.
  - A transport refusal never counts as an expired session.
- **Paths covered:**
  - requester commands (`client.ts` `send`, `run`, `retry`, and the reconcile replay, which now throws and keeps the identity instead of returning a refusal);
  - contributor commands (`contributor-commands.ts`);
  - the save copy and the saved marker (`save-client.ts`, P9b marker repair included);
  - the seen marker (`review-client.ts`, which stays in its retry state);
  - moderation (Hide and Block) goes through the requester command path.
  - Read paths are unchanged: a read can be repeated and holds no identity.
- **F42-1..8 semantics are preserved.** The P9a and P9b journeys, which cover them, pass unchanged in both CSP modes.
- **Before and after (deterministic):**

| Case                                       | Before (`462f22a` logic)                                  | After                                                       |
| ------------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------- |
| Requester Hide, retry refused at the edge  | identity released; a fresh Hide dialog (screenshot below) | identity held; same command replayed; one effect            |
| Contributor command, retry refused at edge | `rejected`, identity lost                                 | `uncertain`, identity held, rate-limit wording              |
| Contributor command, first attempt refused | `unexpected`                                              | `rate-limited`, definite                                    |
| Save copy, retry refused at the edge       | refused, copy identity dropped                            | uncertain, held, rate-limit wording                         |
| Save copy, first attempt refused           | `refused/unavailable`                                     | refused `rate-limited`: "Nothing was saved. Wait a minute…" |
| Saved marker, retry / first attempt        | refused / `refused/unavailable`                           | uncertain, held / refused `rate-limited`                    |
| API's own 429 `quota-exceeded` on a replay | definite                                                  | definite (unchanged)                                        |

- **Evidence:**
  - Unit: `tests/strategy-requests-f44-1.test.ts`, 8 tests.
    - Before: 1 pass and 6 fail out of 7 (`.playwright-cli/p10a/r1/f44-1-before.log`).
    - After: all 8 pass. The eighth test, which checks the response contract, was added afterwards.
  - Browser (P9a `f441` scenarios):
    - Before: "edge refusal of a retry" fails. The requester dialog reverts to a fresh Hide (`.playwright-cli/p10a/r1/f44-1-before-requester.png`).
    - After: both scenarios pass (`.playwright-cli/p9a/screenshots/f44-1-after-requester.png`).

`copy-missing` (P9b) has no client wording and falls back to the generic message. It only arises when a marker is sent without a copy, which the client never does. Recorded, not changed.

## 5. Platform protection: one combined resolver rule (decided in R4)

**Owner decision (R4).** Stay on Vercel Hobby, which allows one active rate-limit rule per project. Production already uses that slot for `Resolve share links`. So instead of two new rules, Strategy Requests extends that rule with an OR group. The separate 120/min/IP general rule of R1–R3 is **deferred**. No Redis, Upstash, new service or application rate limiter is added.

**Production rule today** (read-only `vercel firewall rules inspect`, R4): `Resolve share links`, `rule_resolve_share_links_5ZSjhi`, enabled. Rate limit 30 per 60 s, key `ip`, `fixed_window`, action 429. One condition group: path equals `/api/shares/resolve` AND method `POST`.

**Release configuration.** The same rule, same name, same threshold, one added OR group:

```
Group 1 (unchanged): path eq /api/shares/resolve           AND method eq POST
OR
Group 2 (added):     path eq /api/strategy-requests/resolve AND method eq POST
Rate limit: 30 requests / 60 s, key ip, fixed_window, action rate_limit (429)
```

```
vercel firewall rules update "Resolve share links" \
  --condition '{"type":"path","op":"eq","value":"/api/shares/resolve"}' \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --or \
  --condition '{"type":"path","op":"eq","value":"/api/strategy-requests/resolve"}' \
  --condition '{"type":"method","op":"eq","value":"POST"}' --yes
vercel firewall diff        # review: only the added group may change
vercel firewall publish ... # only with the owner's authorization (FW-p, §9)
```

| Aspect                          | Decision and evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared counter (verified R4)    | **One counter per IP for the whole rule.** 30 `POST /api/shares/resolve` then `POST /api/strategy-requests/resolve` in the same window: every Strategy resolve was refused. In the other order, 30 Strategy resolves then `/api/shares/resolve`: also refused. A burst on either public resolver spends the other's budget for that IP and minute.                                                                                                                          |
| Shared IPs                      | Households, schools, mobile carriers (CGNAT) and corporate proxies share one address. 30 public resolves per minute is now shared across Collection links and Strategy Request links behind that address. A link posted to a large group behind one NAT can exhaust it. A refused user sees the rate-limit message, loses nothing, and can retry after the window.                                                                                                          |
| OR matching (verified R4)       | Each group matches only its own path with `POST`. `GET` to either resolver (405 from the app), `POST /api/team-shares/resolve`, other `/api/strategy-requests/*` routes and pages are not counted.                                                                                                                                                                                                                                                                          |
| Not covered (observation)       | `POST /api/team-shares/resolve` (Team Sharing) is not in the live rule today and is not added here: the decision preserves the existing coverage and adds only the Strategy resolver. Recorded for the owner.                                                                                                                                                                                                                                                               |
| Failure behaviour (verified R4) | The edge answers 429 with `content-type: application/json`, body `{"error":{"code":"429","message":"Too Many Requests","id":"…"}}` and `x-vercel-mitigated: deny`. The clients read it as an edge refusal (`edgeRefusal`, F44-1 and F44-3, §4, §12): a first attempt is refused, a refused retry keeps its identity. A regression pins this shape.                                                                                                                          |
| Database quotas                 | Unchanged and independent. Per-account limits that changing IP cannot evade: 5 open and 30 retained requests, 40 active proposals per request, 3 per contributor, 10 request and 20 proposal writes per day, 256 receipts. That a rate-limited request spends none of them still needs a rehearsal with a real database (P10-B).                                                                                                                                            |
| **Residual risk (accepted)**    | The other Strategy Requests routes (overview, proposals, contributors, commands, markers, moderation) have **no custom edge rate limit**. They still require a verified session and account authorization, are bounded by the per-account database quotas above, and remain behind Vercel's platform DDoS mitigation. A signed-in account can therefore drive read traffic up to the function and database limits. Revisit with a plan change or if Production shows abuse. |
| Rollback (verified R4)          | `vercel firewall rules update "Resolve share links"` back to Group 1 only, then publish. After that, Strategy resolves stopped counting within the same window. Disabling the whole rule would also drop the existing Collection protection, so it is not the rollback.                                                                                                                                                                                                     |
| Write pause                     | `Release 2.0 write pause` (deny writes on `/api/`) already covers these routes. Add the Strategy Requests paths to the writer list that is tested from outside (P10-B B12).                                                                                                                                                                                                                                                                                                 |
| Sequence                        | Firewall preparation and verification stay **before** public Strategy Requests exposure (§9, FW-p).                                                                                                                                                                                                                                                                                                                                                                         |

**Remaining verification (P10-B, authorized disposable rehearsal with a real database):** a refused resolve spends no database quota or budget; the combined rule together with an activated Strategy Requests installation.

**BotID: deferred.** There is no demonstrated benefit:

- Every write requires a verified Google session, bounded by per-account durable quotas.
- The only anonymous endpoint returns nothing for a guessed 24-byte token and is rate-limited.
- Revisit if Production shows account farming against the per-account budgets.

## 6. Operator takedown

**What existed:**

- Account purge, which removes everything the account owns.
- The owner's own close and delete, which only that owner's session can run.

Nothing could close or delete one request by id without purging the account (technical plan §8, discovery §6).

**What was added:**

- `pnpm db:takedown-request <request-id> <close|delete> <direct-host> <database>`, implemented in `src/server/strategy-requests/takedown.ts` and `takedown-target.ts`.
- It uses the account-purge pattern and the migration owner's existing privileges. There is no new migration, grant, route, UI or authentication.

**Safeguards:**

- **One explicit target.** Exactly one lowercase UUIDv7 and exactly one action, validated before any connection. The host and database must match `EDENFORGE_MIGRATION_DATABASE_URL`, as for purge.
- **Same guard as purge.** It runs only as the owner login (not inside a definer), on capability 4, with the control row `ready` or `disabled`. It refuses fenced and restore-blocked databases, and refuses the runtime role (`takedown-unavailable`).
- **Same lock order as purge:** shared fence lock, then the owner's account lock (exclusive, which excludes that owner's and contributors' commands), then the request creation lock, then the row `FOR UPDATE`.

**Close:**

- Same effect as the owner's close: `status='closed'`, `closed_at`, and `revision + 1`, so in-flight owner commands get `revision-conflict`.
- The link, digest, expiry, proposals and moderation are unchanged, and it can be repeated (`already-closed`).
- It is reversible by the owner (Reopen). It is the soft takedown.

**Delete:**

- Same effect as the owner's delete. In one transaction it writes the irreversible tombstone in `strategy_request_deletions` and deletes the row; proposals, contributors and blocks cascade.
- It verifies that all of them are gone and the tombstone is present, then reports `deleted`. A repeat reports `already-deleted`.
- The id can never be created again.
- Recovery v4 carries the tombstone in `deletedRequests`. Take a new checkpoint after a takedown, as after an account deletion (production-release §2).

**Output and errors:** the command prints only the outcome, never request content. The fixed refusals are printed as they are; driver errors stay generic.

**Tests:**

- `tests/strategy-requests-p10a.test.ts` (unit, **PASS**) covers the target validation.
- `tests/strategy-requests-takedown.integration.ts` (`pnpm test:strategy-takedown`, real database). **PASS 11/11** on the disposable branch (§11).
- It covers the R1 list:
  - the runtime role is refused, and the migration owner, through the real command line, is accepted;
  - a wrong host, a wrong database, an invalid action and an invalid (uppercase) id are refused before any change;
  - an unknown id is refused;
  - restore-blocked and fenced installations are refused (fencing is tested last, because it is one-way);
  - close bumps the revision, stays readable as closed, is idempotent and is reversible by the requester (Reopen);
  - delete removes the request, proposals, contributors and blocks, and writes the tombstone in the same transaction; it is idempotent and the id cannot be created again;
  - other requests are byte-identical;
  - the requester's saved Cloud team (P9b copy) is unchanged after a delete;
  - the tombstone is in the recovery backup set under the inventory digest;
  - a takedown racing a requester command, and a delete racing a contribution, give one of the two serial orders, never a mixture.
- **How the races are made deterministic:** the test holds the exclusive fence lock, starts both operations so that both wait on it (it checks `pg_locks` for two waiters), then releases it.
- **Not covered by a test:** a full Recovery v4 backup and restore after a takedown is not run here. It is part of the recovery rehearsal (B5).

## 7. Accessibility and UX

**Coverage that already exists and was re-run (§2):**

- Keyboard paths, focus containment and return in every dialog.
- 44 px targets, no horizontal overflow, reduced motion, light and dark.
- Widths 320, 390, 820 and 1280 (P9a/P9b layouts), and 320–1440 for the P6 and P8-A labs.
- Console clean, no external requests before Play.

The P5 lab also checks live announcements.

**Added in P10-A:**

- **Token contrast audit** (`.playwright-cli/p10a/contrast.mjs`): 54 text and UI pairs in both themes. All pass WCAG 2.2, minimum 3.79:1 for UI borders (needs 3) and 4.87:1 for text (needs 4.5). The translucent tints (`selected`, `*-tint`) cannot be measured from tokens and remain unverified by measurement.
- **P9b observations:**

| Item                                                                                                   | Classification               | Disposition                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UX-P9-2: Block (filled destructive) competed with the primary Save in the reader's bar                 | nonblocking polish, concrete | **Fixed.** Block is `secondary` in the bar; the confirmation dialog keeps the destructive button. Before: red filled Block next to Save at `95aa0d6` (`request-review.tsx:949`). After: `.playwright-cli/p9b/screenshots/reader-*.png`.         |
| UX-P9-3: "Open the proposal any time to read them" implied guidance stays readable forever             | nonblocking polish, concrete | **Fixed** wording: "Readable in the proposal while it is still available to you."                                                                                                                                                               |
| UX-P9-1: mobile sticky action bar density (three rows at 320 px: attribution, Hide/Block, Save)        | nonblocking polish           | **Not changed.** Compacting it means dropping or relocating the attribution line or the button labels, which is a design decision. Recommendation for the backlog: below `md`, show the attribution in the header only and keep one button row. |
| P10-shell-storage-label (UX backlog)                                                                   | nonblocking                  | unchanged                                                                                                                                                                                                                                       |
| Real screen readers (VoiceOver, TalkBack, NVDA), real Safari and iOS playback (D-S2-1 §22.2 items 6–7) | Production gate              | **NOT RUN.** Needs real devices.                                                                                                                                                                                                                |

No accessibility blocker was found.

## 8. Performance

No new thresholds; the measurements are compared with the existing records.

**S1a CPU benchmarks** (`pnpm measure:benchmarks`, same machine class as S1a): no operation regressed, and every p50 is equal to or lower than the S1a record. Examples:

- `projectStrategySnapshot` at 332 forms: 1.48 → 0.58 ms p50.
- `snapshotSchema.parse` at 2,500 forms: 6.89 → 2.28 ms.
- `formAvailability` for a six-slot team at 2,500 forms: 19.7 → 7.2 µs.
- `proposalEnvelopeSchema.parse` at the maximum shape: 2.07 → 0.76 ms.

`measure:payloads` and `measure:ceiling` reproduce the S1a byte figures (snapshot 335,081 B, storage headroom 32,141 B). The scripts overwrite `docs/measurements/strategy-requests-s1a/*.json`; the historical files were restored, and the new outputs are kept in `.playwright-cli/p10a/perf/`.

**Large lists and reader** (new P9a scenario `perf`):

- Shape: 40 active proposals (the per-request cap), and a reader with 6 phases, 40 steps of 400 characters, 3 videos and a 4,000-character explanation.
- Each sample is a full navigation including server render and hydration, with mocked API answers. Median of 5:

| Measure                                     | Desktop 1280, 1× CPU | 390 px, 4× CPU throttle |
| ------------------------------------------- | -------------------- | ----------------------- |
| Request detail until all 40 rows render     | 256 ms               | 996 ms                  |
| Filter All → New → All                      | 141 ms               | 510 ms                  |
| Reader until the last guidance step renders | 222 ms               | 1,032 ms                |

**Bundle** (encoded JS a cold visit downloads, `next start`, fresh context; the flag does not change the bundles):

| Route            | R2.0 `ca650d3` | Candidate                    |
| ---------------- | -------------- | ---------------------------- |
| `/` (Collection) | 359,872 B      | 376,515 B (+16.6 KB, +4.6 %) |
| `/teams`         | 403,863 B      | 418,589 B (+14.7 KB)         |
| `/s`             | 359,872 B      | 376,515 B                    |
| `/t`             | 376,269 B      | 394,737 B (+18.5 KB)         |
| `/requests`      | — (404)        | 376,515 B                    |
| `/r`             | — (404)        | 356,431 B                    |

**Not measured:**

- **What covers the current candidate:**
  - S1a CPU benchmarks (`measure:benchmarks`, above, on R1 product code);
  - payload and ceiling models (`measure:payloads`, `measure:ceiling`);
  - `measure:storage` on a real server (§11);
  - the latency observed while the real-database suites ran, which is not a measurement.
- **S1b is a historical P2-baseline experiment.** It is preserved as it is: its baseline guard refuses any checkout but `s1b-p2-baseline`, and it was not changed.
- **Unverified for the current candidate:**
  - database latency per operation and payload tier;
  - write concurrency and lock contention, with handle allocation at 20+ concurrent contributors;
  - receipt and counter overhead;
  - table growth at 1,000 and 10,000 requests and its query plans;
  - account deletion and recovery cost at the retained maximum.

  These need a candidate-compatible harness. Adapting S1b is P10-B work, never an edit to its guard.

- Save and marker settlement and query invalidation are only exercised against mocked answers, so they are checked for correctness rather than timed. Their database cost is part of the S1b rerun.

## 9. P10-B readiness

**Builds and states:**

- **R2.0** is live at `ca650d3`.
- **RB has never been released on its own.** P2a (`5d95f58`) was merged into P2b (`e0e150b`) and everything after it. The candidate runtime accepts capabilities 3 and 4 (`src/server/db/capability.ts`) and keeps Strategy Requests absent without the flag, so it satisfies the RB definition of §12. `5d95f58` is not recommended as RB, because it lacks every fix since P2b.
- **O1, reviewer's recommendation:** RB is the final release candidate, deployed with the flag off, conditional on B1 passing on S3, S4 and S4A. Do not freeze the RB SHA until the P10-A corrections are accepted.
- **S3** is Production today: 13 journal entries, capability 3.
- **S4** applies `0013`–`0015`: three migrations, where the plan names one.
- **S4A** follows `strategy-requests activate`.
- Recovery code changed after P2b (custody, provenance, `teams.ts`; `git diff e0e150b..HEAD -- src/server/db scripts/recovery.ts`), so every recovery rehearsal must run on the candidate.

**Exact migration journal transition (S3 → S4).** The table is `edenforge_migrations.__drizzle_migrations`. Drizzle stores each entry's `when` as `created_at`.

| Before (S3)                                                                        | Applied in step 3                                                                                                                                                              | After (S4)                                                                                      |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 13 rows; the last is `0012_team_sharing_recovery_v3`, `created_at` = 1796470000007 | `0013_strategy_requests_foundation` (1796787791141), `0014_strategy_request_delete` (1796800000000), `0015_strategy_contributor_commands` (1796900000000), in one `db:migrate` | 16 rows; the last `created_at` = 1796900000000; `db:verify` reports capability 4, not activated |

`activate` (S4A) writes the activation columns of `cloud_team_control_backing`. It adds no journal row.

**RB and RC share one SHA but are separately identifiable deployments.**

- A Vercel deployment is immutable, and its environment is fixed when it is built.
- **RB** is a Production deployment of the candidate SHA, built while `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT` is absent.
- **RC** is a second deployment of the same SHA, built after the owner adds the variable (value `1`) to Production. It gets a new deployment id.
- **How to tell them apart from outside, without an account:**
  - `GET /requests` returns **HTTP 200 under both**. Under RB the page renders the not-found content with `noindex, nofollow`, not the Requests workspace: the async `(codex)` layout streams the document before `notFound()` runs, so the status is already 200 (P10-B F-P10B-01; corrected from "404 under RB"). Do not change middleware, the Proxy, layouts or the gate to force a 404.
  - The navigation shows "Requests" only under RC.
  - The API cannot tell them apart: a disabled flag and an unactivated installation both return the same 503 `strategy-requests-unavailable`, by design.
- **How to tell them apart from Vercel:** the deployment id, plus the variable's presence in that deployment's environment (`vercel inspect <id>`; values are never printed).
- **Rollback RC → RB:**
  1. `vercel promote <RB deployment id>` (instant, with no rebuild): the old deployment keeps its own environment, without the flag.
  2. Then remove the variable from Production, so that no later build picks it up.
  3. Verify RB (F-P10B-01):
     - the Production alias points at the exact RB deployment id, and that deployment's environment has no `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT` (`vercel inspect`; values never printed);
     - "Requests" is absent from the navigation;
     - `GET /requests` shows the not-found content, not the Requests workspace, with `<meta name="robots" content="noindex, nofollow">` (its status is 200 by design);
     - `/api/strategy-requests` and `/api/strategy-requests/resolve` answer 503 `strategy-requests-unavailable`;
     - Collection, Cloud Team Builder and Team Sharing work normally.
  4. Request rows stay byte-identical (§19.4).

**Gate classification (R1).** Evidence from a synthetic or disposable environment counts as a **rehearsal** only. No Production-only gate is reported as passed from it.

| #    | Gate                                                                  | Class                                         | Environment                               | Existing evidence                                                      | Planned verification                                                                                                                                                                                                                                                                                                                                |
| ---- | --------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1   | RB × S3/S4/S4A compatibility suites                                   | offline or isolated rehearsal                 | disposable QA branch                      | P2a/P2b matrix; P4 rerun without two historical suites                 | `test:db`, `test:cloud-api`, `test:sharing-api`, `test:deletion`, `test:sharing-copy`, `test:recovery`, Cloud Teams suites, plus `team-sharing-foundation` and `-legacy-restore` (`EDENFORGE_HISTORICAL_CHECKOUT`) on S3, S4 and S4A with request rows                                                                                              |
| B2   | R2.0 × S4 fail-closed (not rollback evidence)                         | rehearsal                                     | QA branch + checkouts                     | `test:historical-p2` at `ae4b76f` + `ca650d3`                          | rerun on the final migrations                                                                                                                                                                                                                                                                                                                       |
| B3r  | Migration, custody and activation **rehearsal**                       | rehearsal                                     | owner-authorized Production-shaped clone  | `db:migrate`; recovery `init-custody`, `activate`, `cut-issue`         | in the live order: `init-custody` on S3 (**demonstrated through the CLI on S3**, P10-B Phase 3, candidate `23e2034`), custody copy verified, the journal transition above, `db:verify`, `activate`, the advanced custody copy verified, then `cut-issue`                                                                                            |
| B4   | Recovery v4, pre-activation                                           | rehearsal                                     | clone + empty target                      | P2b record, S1b area 7                                                 | v3 pair into a capability-4 target that is not activated; custody record                                                                                                                                                                                                                                                                            |
| B5   | Recovery v4, post-activation                                          | rehearsal                                     | same                                      | same                                                                   | v4 pair with deleted, withdrawn, replaced, hidden and blocked cases (and a takedown tombstone); v3 refused after activation; `--older-cut` + `rotate-after-restore`. Expired requests: not directly exercised (P10-B Phase 3)                                                                                                                       |
| B6   | Rollback RC → RB → RC, flag off, on S4 and S4A                        | rehearsal                                     | Preview or local `next start` + QA branch | none on the candidate                                                  | RB serves Collection, Cloud Team Builder and Team Sharing with request rows present; rows byte-identical (§19.4); `promote` drill as above                                                                                                                                                                                                          |
| B7   | Lost keyring variable and rotation drills                             | rehearsal                                     | Preview + disposable DB                   | §9.4 token proof (P2b)                                                 | variable removed: resolve works, re-copy refused, Replace works; rotation with the old key retained                                                                                                                                                                                                                                                 |
| B14r | Preview smoke with **CSP enforced**, Collection sharing, failed OAuth | rehearsal                                     | branch Preview with development Auth      | P6 local; local enforce (§4)                                           | `EDENFORGE_REQUEST_CSP=enforce` on a branch-scoped Preview variable                                                                                                                                                                                                                                                                                 |
| FW   | Combined resolver rule (§5), isolated                                 | rehearsal                                     | disposable Vercel project                 | none                                                                   | **done in R4** (§13): OR matching, shared counter, 429 contract, rollback. Open: no DB-quota spend, on a rehearsal with a real database                                                                                                                                                                                                             |
| B8   | Second backup-key copy; owner-confirmed keyring copy                  | pre-Production migration                      | owner terminal / password manager         | pending since 2.0 (runbook §12.3)                                      | written confirmation by the owner; keys are never pasted into chat or committed                                                                                                                                                                                                                                                                     |
| B10  | Pre-migration checkpoint                                              | pre-Production migration                      | live source only                          | `backup` + `fence-ledger` of a quiet clone → v3 pair (no `checkpoint`) | backup and fence a quiet clone → the v3 pair. `checkpoint` refuses it by design ("Only an activated v4 cut can become a checkpoint"; P10-B F-P10B-07): a v3 pair is bound to the custody source instead and restores only before `activate`. `cut-issue` needs the capability-4 schema (`issueSharingCut`), so the first issued cut comes after B3m |
| B12  | Writer pause                                                          | pre-Production migration (used during step 3) | Production firewall (owner)               | disabled `Release 2.0 write pause`                                     | Strategy Requests paths added to the writer list; every writer returns the edge deny; quiet database                                                                                                                                                                                                                                                |
| B3m  | `db:migrate` 13 → 16, `db:verify`                                     | pre-Production migration (live)               | Production                                | B3r                                                                    | the journal transition above                                                                                                                                                                                                                                                                                                                        |
| B9   | Authoritative custody verification                                    | pre-activation, and again after `activate`    | Production read + owner                   | custody code (P2b)                                                     | verify the independently held current custody copy after `init-custody` and before `activate`; verify the advanced copy after `activate` and before the flag is enabled (`docs/strategy-requests-recovery.md`)                                                                                                                                      |
| B11  | Managed Auth and RC release provenance                                | pre-activation                                | Production                                | 2.0 §11; activation reads a clean checkout SHA                         | deployed file hashes against the commit; RC deployment id recorded                                                                                                                                                                                                                                                                                  |
| FW-p | Prepare, verify and enable the combined rule on Production            | pre-exposure (P10-C, owner)                   | Production firewall                       | FW                                                                     | update `Resolve share links` with the added OR group as a draft, review the diff (Group 1 unchanged), publish, verify both resolvers with a single legitimate request each; no rate-limit experiment against Production. Rollback: Group 1 only                                                                                                     |
| B15  | `activate`, then RC with the flag                                     | release execution                             | Production                                | B3r                                                                    | S4A; advanced custody copy verified (B9); then RC in the approved staged order; `GET /requests` 200 on RC                                                                                                                                                                                                                                           |
| B14p | Production smoke                                                      | post-activation verification                  | Production                                | 2.0 smoke lacked sharing and failed OAuth                              | production-release §4 plus Strategy Requests, Collection sharing and failed OAuth callback                                                                                                                                                                                                                                                          |
| B13  | Post-release recovery checkpoint                                      | post-activation verification                  | Production clone                          | 2.0 post-Sharing checkpoint                                            | production-release §2 with v4 tooling                                                                                                                                                                                                                                                                                                               |

**Mandatory Production sequence (R2 correction).** Nothing here has been executed. Every live step needs the owner's explicit authorization at the time; a rehearsal of an operation never stands in for its live execution.

0. **Rehearsals (isolated):** B1, B2, B3r, B4–B7, B14r and FW, all on the candidate SHA. Each must pass before step 1.
1. **RB on S3** (release execution): deploy RB, run the Production smoke without Strategy Requests, then soak.
2. **Pre-migration:** B8 confirmed by the owner; `init-custody` live (B3r proved it runs on S3 through the CLI, P10-B Phase 3); B12 writer pause tested; B10 pre-migration v3 pair (backup and `fence-ledger` of a quiet clone; no `checkpoint` for v3).
3. **B3m:** `0013`–`0015` take the database to S4. From this step on, RB is the rollback target. R2.0 is never a functional rollback target after this step.
4. **Pre-activation and pre-exposure:**
   - `init-custody`, if it did not run in step 2; then B9: verify the independently held custody copy;
   - B11 provenance;
   - **FW-p:** stage the added OR group on `Resolve share links` as a draft, review that Group 1 is unchanged, publish, and verify with one legitimate request to each resolver. RB serves the Strategy Requests API as 503, so the rule is live before anything is exposed.
5. **Release execution (B15):** `activate` (S4A); B9 again on the advanced custody copy; then release the flag-enabled RC in the approved staged order.
6. **Post-activation:** B14p smoke, then B13 post-release checkpoint.

**Custody dependencies.** `init-custody` precedes the B9 verification, `activate` and the first `cut-issue`. `activate` advances the custody record before the database marker, so the advanced copy is verified before the flag is enabled. `cut-issue` needs capability 4.

The R0 text ran B1–B14 between steps 4 and 5; R1 put the firewall after the smoke and `init-custody` after the pre-activation checks. Both are corrected above.

## 10. Owner decisions and the environment authorization request

| #   | Decision                                                      | Reviewer's recommendation (R1)                                                                                                                                                             | Status                                                                   |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| O1  | RB SHA                                                        | the final release candidate with the flag off, conditional on B1 (S3/S4/S4A); freeze it only after the P10-A corrections are accepted; RB and RC identifiable and rollback executable (§9) | **open**: conditional on the final accepted candidate and B1 (S3/S4/S4A) |
| O2  | Real-environment Cloud Team Builder, sharing and account runs | isolated development Managed Auth in EdenForge-QA with synthetic accounts; no use of the original project's dev database without separate explicit authorization                           | **approved and executed** (§11)                                          |
| O3  | CSP scope                                                     | application-wide, report-only, then enforced                                                                                                                                               | **implemented** (§4); Preview enforcement: request in §12                |
| O4  | One disposable EdenForge-QA branch                            | yes                                                                                                                                                                                        | **approved and executed** (§11); branch deleted                          |
| O5  | Second backup-key copy and keyring copy (B8)                  | the owner confirms it; never paste keys into chat or commit them                                                                                                                           | **open**: pending the owner's written confirmation                       |
| O6  | Moderation sharing the requester's daily budget               | preserve the budget contract and record the question; no quota change                                                                                                                      | **recorded**: no change                                                  |

**Consolidated authorization request (O2 + O4).** Approved by the owner on 2026-12-11 and executed within this scope (§11). Nothing outside it was created.

- **Project:** EdenForge-QA `rapid-dream-09531232` only (free plan, aws-us-east-1, PG17). Never the original EdenForge project, its development endpoints, or Production. **Production is never cloned for P10-A.**
- **Branch:** one branch, `p10a-disposable-2026-12-11`, from `main` (`br-long-truth-avalzvgj`), which holds no player data.
- **Data:** synthetic only. It is created by the suites themselves:
  - the catalog seed from the repository;
  - synthetic `@example.com` accounts;
  - the `edenforge_test` database with the harness markers that `scripts/disposable-qa/attest.ts` checks before any suite writes.
- **Managed Auth:** Neon Auth provisioned on that branch, with email and password sign-up for synthetic accounts (`tests/browser/prepare-sessions.mjs`) and the local origin trusted. If Neon Auth cannot be provisioned on a non-default branch, I stop and report back; I do not use the original project instead.
- **Env files:** new git-ignored files in the P10-A worktree only, which today holds no `.env` file except `.env.example`. They point only at the new branch's endpoint and Auth URL. Credentials are never printed, logged, screenshotted or committed.
- **Isolation check before any run:**
  - the attestation script verifies the host, the database and the marker;
  - every connection string's host is compared against the new branch's endpoint;
  - the original project's endpoints are refused.
- **Runs, in this scope:**
  - P3, P4, P9b (every section, including the R1 additions F42-2 and F42-3, which have never been executed);
  - recovery, takedown, real HTTP, and the P6 public rehearsal;
  - S1b and `measure:storage`;
  - Cloud Collection, Cloud Team Builder (`cloud-workspace-*`, `run.mjs`), Team Sharing (`team-sharing-flows/states`), account lifecycle and failed OAuth;
  - the B1 compatibility suites on S3, S4 and S4A.
- **Cost:** $0 on the free plan. The branch counts toward the 10-branch limit, and compute is suspended when idle.
- **Clean-up:** delete the branch (which removes its database, roles, endpoint and Auth) and the env files, unless the owner keeps them for P10-B.
- **Not included; a separate approval if wanted:**
  - (a) a branch-scoped Preview variable `EDENFORGE_REQUEST_CSP=enforce` on this branch, for B14r;
  - (b) a disposable Vercel project, to rehearse the firewall rules (FW) without touching the Production project's firewall.

Neither touches Production variables or rules.

For P10-C: the Production clone (B3r), real devices for D-S2-1 items 6–7, and the firewall rules on Production.

## 11. R2: real-environment runs on the disposable EdenForge-QA branch

Run on 2026-12-11 after the owner approved O2 + O4 (§10), on R1 product code (`9b18cff`) with the R2 test fixes, recorded as `b83bf0c`. Evidence and logs are in `.playwright-cli/p10a/r2/` (git-ignored). Credentials were never printed, logged or committed.

**CSP mode in these runs:** report-only, the default. No run set `EDENFORGE_REQUEST_CSP`: the Auth builds (`serve.mjs --build`, `serve-sharing.mjs --build`), the P6 rehearsal build and the HTTP suite's `next dev`. Enforced-mode evidence is local and Guest-only (§4); enforced real Auth is part of the Preview request (§12).

**Activation in these runs is harness-local.** P4, P9b, recovery, takedown and the P6 rehearsal each create their own synthetic databases and activate them inside the harness. The remaining suites ran on `edenforge_test` at S4 (migrated, not activated). None of this is the RB compatibility matrix: B1 on S3, S4 and S4A and the historical legs stay **open**.

**Environment**

- Project EdenForge-QA `rapid-dream-09531232`. Branch `p10a-disposable-2026-12-11` (`br-hidden-bar-avqd7ows`) from `main`, compute `ep-late-field-avtbkur3`, not in any deny list.
- `edenforge_test`: migrated with this candidate's journal (16 rows), catalog seed (217 identities, 332 forms), `pnpm db:verify` passed. `edenforge_runtime` password set in SQL, never through the Neon API.
- Neon Auth (Better Auth) provisioned on `edenforge_test` of that branch: email and password, no verification, localhost allowed. It was first provisioned on `neondb` by mistake, then disabled (no data) and provisioned on `edenforge_test`, which the harnesses require.
- Env files: new, git-ignored, only in the P10-A worktree. Every host in them was checked against the branch's endpoint before the first run. The root database marker was set per harness (`strategy-p4`, `strategy-p3`, `strategy-p6`) before each run, and `scripts/disposable-qa/attest.ts` attested project, endpoint and marker.
- Clean-up: the branch (database, roles, endpoint, Auth) and the env files were deleted after the runs. Leftover disposable databases were checked: none.

**Results on the candidate**

| Suite                                                                              | Result                                                               |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `test:strategy-p3`                                                                 | PASS                                                                 |
| `test:strategy-p4`                                                                 | PASS (after test fix 1)                                              |
| `test:strategy-p9b`, every section, including R1 F42-2 and F42-3 (first execution) | PASS                                                                 |
| `test:strategy-recovery`                                                           | PASS (after test fix 1)                                              |
| `test:strategy-takedown`                                                           | PASS 11/11 (after test fix 2)                                        |
| `test:strategy-http`                                                               | PASS 5/5                                                             |
| `test:strategy-public-rehearsal` (P6, real resolver)                               | PASS 82/82                                                           |
| `measure:storage`                                                                  | PASS: 131,072 bytes accepted, one more refused; model matches server |
| `test:db` (account lifecycle)                                                      | PASS 2/2                                                             |
| `test:deletion`                                                                    | PASS                                                                 |
| `test:sharing-copy`                                                                | PASS                                                                 |
| `test:cloud-api` (includes the failed OAuth callback to `/?auth=error`)            | PASS, against an Auth build on `localhost`                           |
| `test:sharing-api`                                                                 | PASS (after test fix 3)                                              |
| `cloud-teams`, `team-sharing-a2`, `-r1`, `-recovery-v3`                            | PASS                                                                 |
| `team-sharing-request` (needs `--experimental-test-module-mocks`)                  | PASS                                                                 |
| `run.mjs`: `reviewed-revisions`, `pending-cloud`, `account-transition`             | PASS                                                                 |
| `team-builder-cloud-ownership`, `-concurrency-recovery`, `-signed-in-synthetic`    | PASS (Auth build)                                                    |
| `team-sharing-flows`, `team-sharing-states`                                        | PASS (`serve-sharing.mjs --build`)                                   |

**Test fixes (tests only; no product code changed)**

1. `strategy-requests-p4` and `strategy-requests-recovery` had not run since `f94ac3b` (P9b R1 F42-3), which makes the saved marker require evidence of this account's copy. They now record a copy tombstone before each saved marker, as P9b does. The marker, monotonicity and quota assertions are unchanged.
2. `strategy-requests-takedown` (new in R1): a re-create sent an empty description, which the schema refuses before the server; and the owner pool had one connection, so the race gate, `maintain()` and the takedown blocked each other. The pool now has four.
3. `sharing-api` (2026-12-04) wrote shares as the owner without naming a maintenance procedure, which capability 4 refuses. Its two fixture inserts now declare `strategy-requests-v4`, as `cloud-teams.integration.ts` does.

**Failing, and failing on `main` too (not P10-A; accepted in review R2)**

- `progression-and-privacy` (`run.mjs`): the character detail is now the region "Aldo, details" rather than a dialog named "Aldo". It stays open after a save, and the Collection behind it is inert while it is open.
- The four `cloud-workspace-*` suites: the R2 text blamed the 2.0 redesign. The follow-up session found the cause is the build instead: `/teams` is prerendered, and shows the Cloud workspace only when the build has `EDENFORGE_CLOUD_TEAMS_DEVELOPMENT=1` as well as the Auth variables. `tests/browser/serve.mjs` does not set that flag. With it, `-session`, `-reconciliation` and `-modal-recovery` passed unchanged there. That result is the follow-up's own report and has not been re-verified here.
- P10-A changes nothing under `src/features/collection`, `src/features/teams`, `src/features/team-builder`, `src/app` or `src/components` relative to `95aa0d6`.
- **Follow-up, done:** PR alejandrowp3/edenforge#45 restored all five suites; they passed 5/5 with real Auth at `4165507` and were accepted independently. It merged into `main` as `ad95489` and into P10-A in R4 (§13). The real-Auth suites were not repeated only for the integration; the integrated candidate runs them in the next authorized rehearsal.

**Not run, and why**

- S1b areas 1–5 and 7: the harness measures the P2 baseline and refuses any other checkout by design.
- `cloud-teams-recovery`, `cloud-teams-rollback`, `team-sharing-foundation`, `team-sharing-legacy-restore` and the v1 `test:recovery`: they need a historical checkout or database (`EDENFORGE_HISTORICAL_CHECKOUT`, migrations through 0009). They belong to the B1 matrix.
- B1 legs on S3 and S4A: the suites above ran on S4 (migrated, not activated). The S3 and S4A legs remain for P10-B.
- Preview CSP enforcement and the firewall rehearsal: separate approvals, not given.

## 12. R3: F44-3, sequencing, takedown assertion and the remaining environment request

**F44-3 (potential HIGH): reproduced on `b83bf0c`, fixed.**

- **Defect:** `readCommandFailure` marks every failed answer without the API's JSON `error` as `transport`. `classifyOutcome`, and the copy and marker paths in `save-client.ts`, then treated a first-attempt transport failure as definitive whatever its status. A body-less 408, a proxy's HTML 403 or 404, or a malformed 400 therefore spent the identity, even though the command may have committed. The next action minted a new identity.
- **Reproduction:** `tests/strategy-requests-f44-3.test.ts` against `b83bf0c`: 13 of 14 failed, each with `rejected`/`refused` where `uncertain` was required. Log: `.playwright-cli/p10a/r3/f44-3-before.log`.
- **Fix (client only, no new architecture):** one predicate, `edgeRefusal` in `commands.ts`: a 429 without the API body. It is the only answer the service did not write that settles a first attempt.
  - `classifyOutcome` returns `rejected` for it only on a first attempt.
  - Any other transport failure on a first attempt is `uncertain`, and the identity is held.
  - A refused replay stays `uncertain` with `refused` (F44-1, unchanged).
  - `sendCopy` and `sendMarker` use the same predicate.
  - The seen marker already held its identity on any transport failure, and the requester's reconciliation replay already treated transport as unsettled, so neither changed.
- **What is unchanged:**
  - the service's own JSON refusals, including 429 `quota-exceeded` and `receipt-capacity`;
  - receipt replay;
  - `stale-generation` (review again);
  - account-ownership and session handling, where `expire()` runs only on the service's own 401 and never on transport;
  - 5xx as uncertain.
- **Evidence status:** R3 simulated the edge answer as a body-less 429. R4 captured the live one (§13): a JSON body whose `error` is an object, plus `x-vercel-mitigated: deny`. The predicate classifies it as an edge refusal unchanged; a regression pins the observed shape.

| Regression (required list)                                                       | Where                                                                                                                       | Result |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1. First-attempt edge rate limit is an honest refusal                            | contract; contributor, copy and marker lifecycles; F44-1 suite                                                              | PASS   |
| 2. Edge-refused retry keeps its exact identity                                   | contract; F44-1 suite; P9a `f441`                                                                                           | PASS   |
| 3. Ambiguous first attempt (408, HTML 403/404, malformed 400) keeps the identity | contributor, copy and marker lifecycles; requester P9a `f443` (body-less 408 after commit)                                  | PASS   |
| 4. Repeated ambiguous answers mint no new identity                               | the same lifecycles, three attempts each; P9a `f443` (three posts, one identity, applied once)                              | PASS   |
| 5. Definitive API refusal and receipt replay unchanged                           | contract (409, 429 `quota-exceeded`, first attempt and replay); contributor 409; F44-1 API 429                              | PASS   |
| 6. Retired generation and ownership unchanged                                    | contract `stale-generation` → review; copy `stale-generation` → `generation-changed`; copy 403 → `session`; full unit suite | PASS   |

**F44-2: sequencing.** §9 now puts the isolated firewall rehearsal in step 0, and live firewall preparation and enabling (FW-p) before any enabled RC is exposed. Activation, the staged flag-enabled RC, the smoke and the post-release checkpoint follow, in that order. The custody dependencies are explicit:

- `init-custody` precedes the custody verification, `activate` and the first `cut-issue`;
- the advanced custody copy is verified after `activate` and before the flag;
- `cut-issue` needs capability 4, so the pre-migration checkpoint is a v3 pair.

Whether `init-custody` can run on S3 is for B3r to prove. The tests exercise it only on the current schema. Rehearsal and live execution of each operation are separate rows.

**Takedown assertion.** The concurrent contribution in `a delete and a concurrent contribution serialize` must now be either `(succeeded)` (the submit ran first and the delete removed it) or `request-unavailable` (the delete ran first). Anything else fails. The deletion, tombstone and dependent-row assertions are unchanged. It typechecks. Per review R2 it is verified on the next authorized disposable database; no branch was created for it. The full takedown-tombstone recovery rehearsal stays in P10-B (B5).

**Focused verification on the R3 candidate**

| Check                                              | Result                              |
| -------------------------------------------------- | ----------------------------------- |
| typecheck, lint, catalog, build                    | PASS; lint 0 errors, 2 old warnings |
| Unit                                               | 391/391 (adds 14 F44-3 tests)       |
| F44-1 + F44-3 regressions                          | 22/22                               |
| P7 + P8-B journeys (contributor)                   | 554/554                             |
| P9a journeys (requester, incl. `f441`, new `f443`) | 553/553 (545 + 8 F44-3 checks)      |
| P9b journeys (save copy and marker)                | 370/370                             |

These ran in report-only mode; F44-3 changes no CSP surface, so the R1 enforced-mode evidence stands. The real-database suites were not repeated: no server code changed.

**Consolidated environment authorization request (Preview and firewall).** Nothing below has been created or changed. One approval covers this whole scope and nothing outside it. It never touches Production variables, Production rules or the Production database.

1. **Enforced-CSP Preview of this branch (B14r).**
   - **Configuration:** branch-scoped Preview variables on project `edenforge` (`prj_p3kL4Xje2xhBRnV8j1oTLuSwLwi8`) for `feat/p10a-release-hardening` only:
     - `EDENFORGE_REQUEST_CSP=enforce`;
     - `EDENFORGE_CLOUD_TEAMS_DEVELOPMENT=1`, `EDENFORGE_TEAM_SHARING_DEVELOPMENT=1` and `EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1`;
     - a synthetic `EDENFORGE_TEAM_SHARE_KEYRING` generated for this run;
     - `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` (random), `NEON_AUTH_APP_ORIGIN` (the branch alias) and `NEON_AUTH_DISCORD_ENABLED=false`;
     - `EDENFORGE_DATABASE_URL` (runtime role, pooled).
   - **Not reused:** the existing branch-scoped Preview variables of other branches, which point at the original project.
   - **Deployment Protection:** unchanged. Access is through the owner's signed-in browser or an existing protection bypass. Protection is never weakened.
2. **Isolated synthetic Auth and database for that Preview.** One new disposable EdenForge-QA branch, `p10a-preview-<date>`, from `main`:
   - `edenforge_test`, migrated and seeded, with the runtime role;
   - Neon Auth on `edenforge_test`, with the Preview alias as a trusted domain;
   - synthetic `@example.com` accounts only.

   It is $0 on the free plan. The same branch also runs the strengthened takedown assertion.

3. **Disposable Vercel project for the firewall rehearsal (FW).**
   - **Project:** a new project `edenforge-fw-rehearsal` in the same team, deploying this branch with no database variables, so the API answers 503 behind the rules.
   - **Rules:** the two R3 rules, the resolver rule at 30/min/IP and the general rule at 120/min/IP. (Superseded in R4 by the combined rule of §5.)
   - **Load:** about 500 synthetic requests from one IP.
   - **Cost:** negligible at this volume. Rate-limit availability and pricing on the team's plan are confirmed before creation; if the plan cannot host both rules, I stop and report.

**What would be verified after approval**

- the deployed HEAD and the enforced `Content-Security-Policy` response header (not report-only);
- real sign-in, account switching, sign-out and the failed OAuth callback;
- Collection, Cloud Team Builder and Team Sharing under enforcement;
- direct loads and client navigation into and out of `/requests`, `/r/…` and the player routes;
- YouTube consent, `youtube-nocookie` frames only, and refused outbound connections;
- on the rehearsal project: matching, ordering, both limits, the live 429 shape (which settles F44-3's simulated contract), that a refused request never reaches the function or charges a database quota (function logs, budget counters), and rule rollback.

**Clean-up:** remove the branch-scoped Preview variables, delete the Preview's Neon branch, and delete the rehearsal project and its rules. Real Safari, iOS and screen readers are not covered by browser emulation and stay with P10-C (D-S2-1).

## 13. R4: authorized environment runs (2026-12-11)

The owner authorized the three items of §12. Everything ran on disposable resources with synthetic data. Nothing in Production changed: variables, rules, database and deployments are untouched. Evidence is in `.playwright-cli/p10a/r4/` (git-ignored).

**Environment**

- EdenForge-QA branch `p10a-preview-2026-12-11` (`br-silent-lab-avgybm89`, compute `ep-lingering-voice-avxwbxeh`). `edenforge_test`: 16 migrations, catalog seed, `db:verify` passed. `cloud_team_control` set to `ready` under the capability-4 maintenance procedure. Neon Auth on `edenforge_test` with the Preview alias as a trusted domain.
- Ten branch-scoped Preview variables on project `edenforge` for `feat/p10a-release-hardening` only, sensitive, values generated locally and never printed. Deployment `dpl_Bdaut2gMi2inV2EJ8SVUJq47yGUU`: a rebuild of `a892be3` with them. Deployment Protection unchanged; the owner signed in to Vercel for access.
- Disposable project `edenforge-fw-rehearsal`: deployed from `git archive a892be3` (no env files), no database variables, so the API answers 503. Vercel Authentication was limited to its Previews so requests could reach the function.

**Enforced CSP on the Preview with real Auth: PASS**

- `Content-Security-Policy` (enforced, no report-only header) on `/`, `/teams`, `/requests` and the 404 pages; `connect-src 'self'`, `frame-src https://www.youtube-nocookie.com`, `frame-ancestors 'none'`.
- Two synthetic `@example.com` accounts on the disposable Auth (the app offers social sign-in only; the session cookie came from Auth sign-up, as in the browser suites). Session: `cloud: true`.
- Collection: an ownership change saved to the cloud (`POST /api/collection` 200; one `collection_forms` row).
- Cloud Team Builder: a team created (`POST /api/teams` 200).
- Team Sharing: a 7-day link published (`/api/team-shares` 200). Account switching to B, a direct load of `/t#s=…` (`/api/team-shares/resolve` 200), and a copy to B's Cloud teams. The database shows 2 teams, 1 share and their receipts.
- Client navigation between Collection, Team Builder and Requests, and direct loads of each.
- Sign-out (`/api/auth/sign-out` 200, session gone). The failed OAuth callback (`/auth/complete` without a session) lands on `/?auth=error` with "Sign-in couldn't complete. Try again." "Continue with Google" reached `accounts.google.com`; no Google sign-in was made.
- Every request the app made was same-origin. The one CSP violation: the Vercel Toolbar script (`vercel.live/_next-live/feedback/feedback.js`), which Vercel injects into Previews for signed-in team members only. It is not part of the app; Production does not inject it. Decision for the owner: accept that the toolbar is unavailable on enforced Previews, or allow `vercel.live` on Preview builds only.
- **Not verified here:** Strategy Requests themselves (the Preview database is not activated, so `/requests` shows its unavailable state; `/api/strategy-requests` 503), the YouTube consent and frame (they live in the Strategy Requests guidance, so they keep their R1 local enforced-mode evidence), and small viewports on the Preview.

**Firewall rehearsal, part 1: the R1–R3 two-rule design (superseded)**

- **Plan limit:** publishing both rules active failed with "Hobby projects can have 1 active rate limit rule" (402). The two-rule design of §5 cannot be live on this plan. Production already uses that one slot: `vercel firewall rules list` (read-only) shows "Resolve share links" as an enabled Rate Limit (30/60s). Strategy Requests therefore cannot get any active rate-limit rule on this plan without replacing it. Owner options: Pro; one combined rule; or a different split. This is an owner decision and blocks FW-p as written.
- **Resolver rule alone (30/min/IP, POST only):** 30 POSTs reached the app (503), the next 10 got 429. GETs to the resolver and other API paths were not counted.
- **General rule alone (120/min/IP, excluding the resolver):** 120 reached the app, the next 10 got 429. While that client was over the limit, `POST /resolve` still reached the app (the negated condition holds) and `/` answered 200.
- **Rollback:** after exceeding the limit, disabling the rule and publishing let the next POSTs reach the app within the same window.
- **Live 429 shape (settles F44-3's simulated contract):** `content-type: application/json`, body `{"error":{"code":"429","message":"Too Many Requests","id":"…"}}`, header `x-vercel-mitigated: deny`. `readCommandFailure` gives `{code: "rate-limited", transport: true}` and `edgeRefusal` is true. A new regression pins this shape (F44-3 suite 15/15).
- **Never reaches the app:** the firewall's own count matched (10 rate-limited); the refused answers carry the platform's body and header, not the app's 503. Database quota was not observable: the project had no database. Both rules were never active together, so their interaction is proven only by the negated condition.

**Firewall rehearsal, part 2: the combined rule (owner decision, §5)**

Same disposable project. The two rules were removed and the combined rule created exactly as §5: Production's Group 1 (`POST /api/shares/resolve`) OR Group 2 (`POST /api/strategy-requests/resolve`), 30/60 s, key `ip`, `fixed_window`. Each run started in a fresh window, from one IP.

| Check                            | Result                                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing resolver protected      | 30 `POST /api/shares/resolve` reached the app (its 404 for an unknown link).                                                                                                             |
| Counter shared, one direction    | Right after, 5 `POST /api/strategy-requests/resolve`: all 429.                                                                                                                           |
| Counter shared, other direction  | New window: 30 Strategy resolves reached the app (503, no database), the next 2 got 429; then 3 `POST /api/shares/resolve`: all 429.                                                     |
| OR matching and unaffected paths | While the IP was limited: `GET /api/strategy-requests/resolve` 405, `POST /api/team-shares/resolve` 503, `GET /api/strategy-requests/requests` 503, `/` 200. None counted, none limited. |
| 429 contract                     | `application/json`, `{"error":{"code":"429","message":"Too Many Requests","id":"…"}}`, `x-vercel-mitigated: deny`: the shape pinned in the F44-3 suite.                                  |
| Rollback                         | After 30 + 4 Strategy resolves (4 refused), the rule was updated back to Group 1 only and published; the next 5 Strategy resolves in the same window reached the app.                    |
| Shared IPs                       | Every probe came from one IP. The counter is keyed by IP only, so everyone behind one address shares the 30 per minute across both resolvers.                                            |
| Not verified                     | That a refused request spends no database quota (the project had no database).                                                                                                           |

Sanitized evidence: `comb-*.json`, `rehearsal-combined-rule.json` and `prod-resolve-rule.json` (read-only) in `.playwright-cli/p10a/r4/`.

**CSP: owner decision.** The strict policy stays. The Vercel Toolbar cannot load on enforced Previews; this is an accepted Preview-only limitation, and `vercel.live` is not allowed. The Preview evidence covers the flows listed above. Strategy Requests and the YouTube consent and frame on an activated real Preview stay open for P10-B; the R1 local enforced-mode evidence is kept.

**Takedown on the disposable branch: PASS** 11/11, including the serial race assertion of R3 (§12).

**Clean-up: done and verified** (owner authorization of R4). Before deleting, the identities and scope were checked and sanitized metadata saved to `cleanup-manifest.json` (keys, ids, non-secret values; no secrets).

- The ten branch-scoped Preview variables were removed first, each confirmed by name. The project now lists none for `feat/p10a-release-hardening`. No pre-existing variable was touched.
- Neon branch `p10a-preview-2026-12-11` (`br-silent-lab-avgybm89`) deleted with its Auth and data. EdenForge-QA now holds only `main`.
- Vercel project `edenforge-fw-rehearsal` (`prj_ps1GgPYa3EQ0iWVwBo0KQMZfiCtf`) deleted with its deployments and rule. Its URL answers 404; the team lists only `edenforge` and `edenforge-dev`.
- Local: the six env files that pointed only at the deleted branch, the synthetic session tokens and the scratch source copy were deleted. A scan of the kept evidence found no credentials.
- The Preview deployment `dpl_Bdaut2gMi2inV2EJ8SVUJq47yGUU` stays behind Deployment Protection; without the variables and the branch it can no longer reach any database or Auth.

**PR #45 integration.** `main` `ad9548993e3ded1c8787be602b9c84b8850421b0` was merged into P10-A without rewriting history (merge `c8ac14e`, parents `6f074f1` and `ad95489`, no conflicts). It brings only `tests/browser/progression-and-privacy.js` and `tests/browser/serve.mjs` (the build flag for Cloud Teams). Their evidence stays at `4165507`.

**Verification on the integrated candidate** (P10-A + `ad95489`): typecheck, `catalog:verify` and production build PASS; lint 0 errors (2 old warnings); unit 392/392. Browser journeys and real-database suites were not repeated: the integration changes only two browser-suite files, and R4 changes no product code since `a892be3` (P7+P8-B 554/554, P9a 553/553, P9b 370/370 there).

**Remaining P10-B prerequisites**

- An authorized rehearsal with a real, activated database:
  - a refused resolve spends no database quota;
  - Strategy Requests, YouTube consent and frames under enforced CSP on a real Preview;
  - the integrated candidate's real-Auth browser suites (including the five restored ones);
  - the takedown-tombstone recovery (B5).
- B1 on S3, S4 and S4A and the historical legs; B3r with `init-custody` on S3; B8, B11, B12 and B14r; the RB SHA (O1) and the backup-key copy (O5).
- Candidate DB performance (§8).
- FW-p on Production only with the owner's authorization, before exposure.

## 14. P10-B: rehearsal findings and corrections (2026-12-11)

Isolated rehearsals only, on the owner-authorized L1 (local worktrees) and N1 (EdenForge-QA branch `p10b-matrix-2026-12-11`, compute `ep-sweet-king-avta5mlc`). Synthetic data only. Production, its firewall and every feature flag are untouched. None of this is a Production gate.

Phase 1 (candidate `cba8fdc`) is in `.playwright-cli/p10b/phase1-report.md` with its evidence. The owner accepted it provisionally; it is not repeated here.

### F-P10B-01: rollback verification

Under RB, `GET /requests` answers HTTP 200 with the not-found content and `noindex, nofollow`, not 404. The async `(codex)` layout streams the document before `notFound()` runs (`src/app/(codex)/requests/page.tsx`). §9 is corrected: RB is identified by its deployment id and flag configuration, the absence of "Requests" in the navigation, the not-found content with `noindex`, 503 `strategy-requests-unavailable` from the API, and Collection, Cloud Team Builder and Team Sharing working normally. Middleware, the Proxy, the layouts and the gate are unchanged.

### F-P10B-02: keyring handling (B7)

**Defect, reproduced on `cba8fdc`.** `strategyRequestDetail`, `strategyRequestLink`, `previewStrategySnapshot` and `runStrategyCommand` parsed the keyring as a default parameter, before the capability gate. With `EDENFORGE_TEAM_SHARE_KEYRING` absent or invalid:

- over HTTP on S4A (RC build of `cba8fdc`, N1): detail, link (even for an unknown id) and preview answered **500 `unexpected`**;
- in-process on S3 and an unactivated S4: the same four operations failed with an unmapped `team-share-keyring-invalid` (500) instead of 503 `strategy-requests-unavailable`.

**Correction** (`dfae6f9`, `src/server/strategy-requests/service.ts` only). The keyring is read after the gate, and only by the operations that use key material. Absent or invalid configuration answers 503 `strategy-requests-unavailable` without saying why. The contract is in `docs/strategy-requests-api.md` ("Keyring configuration"). No fallback key, no regenerated version, no change to stored digests or to parsing; no other error is converted.

**Regressions:** `pnpm test:strategy-keyring` (disposable databases on N1, real migrations): 5/13 on `cba8fdc`, **13/13** on `dfae6f9`.

| Keyring                                                    | Owner operations                                                                                                                                          | Public link                        |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| complete                                                   | all work                                                                                                                                                  | resolves                           |
| rotated (1 kept, 2 current)                                | re-copy returns the same link; new requests use version 2                                                                                                 | resolves                           |
| historical version 1 removed, valid current version 2 kept | re-copy 409 `link-unavailable`, `keyVersionAvailable: false`; Replace works and the new link resolves                                                     | old resolves; replaced one 404     |
| whole keyring absent or invalid (no valid current key)     | link, preview, create and replace 503 `strategy-requests-unavailable` with nothing written; detail and edit work; unknown and foreign ids keep 404 parity | resolves through its stored digest |
| any, on S3 or unactivated S4                               | every operation 503 `strategy-requests-unavailable`                                                                                                       | —                                  |

Removing an old historical key while a valid current key remains is not the same as losing the keyring: Replace needs a valid current key, so it works in the first case and is refused in the second. A create that committed replays its original result byte-for-byte once a valid keyring is back; while it is missing, the retry is refused, not re-executed.

**B7 over HTTP** (RC build of `dfae6f9` on N1's S4A, one synthetic account across restarts with each keyring; `.playwright-cli/p10b/b7/`): the table above holds end to end. On `cba8fdc` the same run answered 500 for detail, link and preview.

**Team Sharing (inspected, unchanged).** `previewCloudTeam` also parses the keyring eagerly, and `mutateTeamShare` lazily; an unusable keyring answers 500 `unexpected` there. This is R2.0 behavior, unchanged since `667117a` and in Production today with a valid keyring, so it is recorded, not changed: it is not a P10 release blocker. Shared-team links resolve by digest and need no key.

### Phase 1 test hygiene

- **A1, historical compute.** `tests/cloud-teams-recovery.integration.ts` at `2c00177` asserts the original project's Development endpoint, which rehearsals may not use. The run used an untracked copy with one literal changed:

  ```diff
  -    assert.ok(owner.hostname.startsWith("ep-round-water-bbcg0p0g."));
  +    assert.ok(owner.hostname.startsWith("ep-sweet-king-avta5mlc."));
  ```

- **A2, capability-aware fixtures (S3 only).** The candidate's `account-deletion`, `cloud-teams` and `sharing-api` suites are written for capability 4: their fixtures use the maintenance label `strategy-requests-v4`, and they purge through the legacy `purgeAccount`, which is fenced on S3 since `0012` (R2.0's own `test:deletion` fails the same way on S3). The S3 run used untracked copies that change only those calls; every assertion is unchanged:

  ```diff
  +import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";
  -        sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
  +        sql`set local edenforge.maintenance_capability='team-sharing-v3'`,
  -    await purgeAccount(admin.db, victim);
  +    await purgeTeamSharingAccount(admin.db, victim);
  ```

  Full diffs: `.playwright-cli/p10b/b1-s3/*-s3-adaptation.diff` and `b1-hist/cloud-teams-recovery-adaptation.diff`.

- **Fixtures that leave invalid receipt data.** `tests/cloud-teams.integration.ts` deliberately writes non-UUIDv7 receipts (line 335) and removes a receipt without its counter (line 391), and leaves those synthetic accounts behind. A later backup of that database then fails, correctly. Never run it against a database that will be a recovery source; use a throwaway database, or purge only those synthetic accounts with `db:purge-account`. Backup validation is not weakened.
- **Recovery readiness.** Before any rehearsal backup, run the read-only preflight (`.playwright-cli/p10b/tools/recovery-preflight.ts`): it runs the product's own backup in its read-only transaction and discards the result. N1's `edenforge_test` passes it.
- **Guest and Cloud builds.** `tests/browser/serve.mjs` always sets `EDENFORGE_CLOUD_TEAMS_DEVELOPMENT=1` (PR #45). `team-builder-cloud-ownership` and `team-builder-signed-in-synthetic` need a build with development Auth but **without** that flag; build one separately (Auth variables only, then `next start`). They pass there.
- **`team-sharing-states`** needs `playwright-cli -s=<session> state-load .playwright-cli/remediation-A.json` in the opener session before `run-code`, as its header says.

### Candidate database performance (§8, P10-B)

`pnpm measure:p10b:db <out.json>` (`scripts/measurements/p10b/db-latency.ts`) measures the current service on the current schema: a disposable, activated database on N1 (us-east-1), the runtime role through the pooler, from a Windows client in another region. It shares no code with S1b, whose baseline guard is unchanged. It records; it sets no threshold, and none was set after measuring.

Fixture: one requester at the retained maximum (30 requests), the measured request at the per-request cap (40 active proposals). 100 samples per operation after 10 discarded (36 for a new copy: one per proposal). Candidate `dfae6f9`. Results: `docs/measurements/strategy-requests-p10b/db-latency.json`.

| Operation                       | End to end p50 / p95 / p99 (ms) | Statements issued | Server time per op (ms) |
| ------------------------------- | ------------------------------- | ----------------- | ----------------------- |
| bare `select 1`                 | 98 / 102 / 105                  | —                 | 0.01                    |
| empty session (floor)           | 484 / 500 / 518                 | 0                 | 0.12                    |
| resolver, known link            | 879 / 898 / 900                 | 4                 | 0.76                    |
| resolver, unknown link          | 892 / 1,018 / 1,419             | 4                 | 0.70                    |
| requester overview (30)         | 1,158 / 1,193 / 1,198           | 7                 | 1.22                    |
| requester detail                | 1,179 / 1,199 / 1,206           | 7                 | 1.13                    |
| proposal list (40)              | 1,278 / 1,369 / 1,378           | 8                 | 1.76                    |
| contributor: my contributions   | 1,182 / 1,222 / 1,267           | 7                 | 1.68                    |
| contributor write: revise       | 1,375 / 1,406 / 1,459           | 6                 | 1.40                    |
| marker: seen                    | 1,171 / 1,199 / 1,209           | 7                 | 1.25                    |
| copy to my teams: new copy      | 2,858 / 2,964 / 2,971           | 24                | 1.81                    |
| copy to my teams: existing copy | 1,876 / 1,967 / 2,149           | 14                | 0.84                    |

Server time comes from `pg_stat_statements` in the disposable database: every statement the runtime role ran, session statements included, divided by the samples. It stays under 2 ms for every operation. End-to-end time is almost entirely round trips: about 98 ms each from this client, times the session's five statements plus the operation's own. From a Vercel function in the database's region each round trip is a few milliseconds, so these end-to-end figures are an upper bound, not a Production latency. The new copy issues the most statements (24): its cost is round trips, not database work.

Still unmeasured: write concurrency with 20+ simultaneous contributors, table growth at 1,000 and 10,000 requests, and account deletion and recovery cost at the retained maximum.

### Phase 3: recovery rehearsals B3r, B4, B5 and focused B7 (2026-12-12)

These are isolated rehearsals on N1 (EdenForge-QA `rapid-dream-09531232`, branch `p10b-matrix-2026-12-11`, compute `ep-sweet-king-avta5mlc`). All data is synthetic. They are not Production gates.

Every operator procedure ran through the shipped CLIs as child processes:

- `scripts/database.ts`: `migrate`, `seed`, `purge-account`, `takedown-request`;
- `scripts/recovery.ts`: `init-custody`, `activate`, `cut-issue`, `backup`, `fence-ledger`, `checkpoint`, `restore`, `rotate-after-restore`;
- `scripts/verify-database.ts`.

Player and Strategy data came from the product's service functions under the runtime role. Fixture setup is labelled as such in the log: database creation, quiet `TEMPLATE` clones, and setting Cloud Teams `ready` as in Production.

**Topology (seven new databases on the same compute; `edenforge_test` untouched).**

| Database                           | Purpose                                                                                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `edenforge_p10b_rec_source`        | Designated synthetic active installation. R2.0 (`ca650d3`) migrate and seed to S3, then the candidate migrate to S4 and `activate`. It is the only database that was issued cut identities. |
| `edenforge_p10b_rec_clone_v3`      | Quiet clone at S3. v3 backup and `fence-ledger` (now fenced).                                                                                                                               |
| `edenforge_p10b_rec_target_b4`     | New, empty, candidate-migrated, unactivated capability 4. Received the B4 v3 restore. It was then captured and fenced as the pre-activation v4 artifact.                                    |
| `edenforge_p10b_rec_clone_v4a`/`b` | Quiet clones after cut 1 and cut 2. v4 backup and `fence-ledger` (now fenced).                                                                                                              |
| `edenforge_p10b_rec_target_latest` | New, empty. Received the refusal cases, then the cut 2 restore.                                                                                                                             |
| `edenforge_p10b_rec_target_older`  | New, empty. Received the refusal without `--older-cut`, the cut 1 restore and `rotate-after-restore`.                                                                                       |

**Isolation.**

- The protocol binds an artifact to direct host plus database, `source_id`, generation and (v4) activation, cut identity and inventory. It compares the endpoint between backup and ledger, never against the target. A target is identified by its own `source_id` and must be empty and `disabled`/`restore-blocked`.
- Separate databases on one compute therefore meet every identity and endpoint check. No gate required a distinct endpoint. **Accepted:** these same-compute recovery rehearsals (quiet `TEMPLATE` clones).
- **Not executed:** a genuine Neon branch clone (copy-on-write, different host) as the quiet source for B10/B13. It needs no code path beyond the one exercised, but the clone procedure itself (branch creation and its connection strings) remains a separate rehearsal.

**F-P10B-06 (fixed, release-blocking for recovery).**

- **Defect:** a real Save to my teams (`mutateTeams` `import-proposal`, P9b) writes `copy: "created" | "existing"` into the Cloud Team receipt. The backup's strict receipt schema refused it (`Unrecognized key: "copy"`), so every backup of an activated installation failed while such a receipt was retained.
- **Why it went undetected:** the v4 recovery suite created its saved copy as a fixture (a tombstone), never through the command.
- **Fix:** `sharing-recovery.ts` `teamResult` accepts the optional `copy` enum, only alongside `teams`. Receipts still restore empty.
- **Regression:** the v4 recovery suite now saves a real copy before the cut. It failed before the fix and passes after it.

**F-P10B-07 (documentation).** `checkpoint` refuses a v3 pair by design. The B10 row and step 2 above are corrected. A v3 pair restores against the custody source only while custody records no activation.

**Results.**

| Gate | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B3r  | **Passed (rehearsal).** `init-custody` ran on S3 through the CLI and left the control row unchanged. An independent custody copy was verified byte-identical. `cut-issue` on S3 is refused (needs capability 4), and so is `checkpoint` of the v3 pair. The candidate `migrate` took the journal from 13 to 16 rows, with the first 13 unchanged and `1796787791141`, `1796800000000`, `1796900000000` added. `verify-database` passed. Capability 4/4 and player tables were byte-identical across the migration. Strategy Requests stayed unavailable before activation. `activate` from the clean candidate checkout recorded custody first (release `23e2034`), and the advanced copy was verified. Cuts were issued only against the source; fenced captures refuse `cut-issue`.                                                                                                                                                                                                                                                                                  |
| B4   | **Passed (rehearsal).** Refused, and the target left empty: missing artifact, tampered artifact (authentication failure), wrong target identity, the source as target. The v3 pair restored into the new empty capability-4 target: `disabled`, generation changed, lineage equal to the custody source, still unactivated. Collection, Cloud Teams, Team Sharing and account tombstones were byte-identical. Receipts and the eight Strategy tables were empty. Old-generation Cloud Team and Team Sharing commands are refused (`stale-generation`). New ones work after the operator reopens. A kept Team Sharing link resolves. Strategy Requests stayed unavailable. A second restore into the now-populated target is refused.                                                                                                                                                                                                                                                                                                                                   |
| B5   | **Passed (rehearsal), latest cut.** Expired-request recovery was **not directly exercised** (see below). Dataset: active, closed and replaced requests; 2 owner deletions; 2 operator takedowns; a withdrawn, a hidden and a blocked contributor's proposal; a seen and saved proposal; a saved Cloud copy; budget rows. Refused on a new empty target: the v3 pair after activation, the pre-activation v4 pair, a mismatched pair (backup A with ledger B), another installation's custody (wrong lineage), a foreign artifact, and `--older-cut` on the latest cut. Cut 2 then restored with all player and Strategy tables byte-identical to the capture. After the restore: receipts empty; deleted and taken-down links 404 with tombstones kept; the withdrawn proposal stays withdrawn; replaced links stay invalid while current links re-derive identically and resolve; hidden, blocked and saved states survive; a spent daily budget still refuses (`quota-exceeded`); old-generation Strategy, contributor and team commands are refused; features work. |
| B5   | **Passed (rehearsal), older cut.** Cut 1 without `--older-cut` is refused. With it, the target is `restore-blocked` with rotation pending, and Strategy reads and resolves answer unavailable. `rotate-after-restore` is refused without a keyring and runs with the synthetic one; a second rotation is refused. After it, pre-rotation links 404 and a newly derived link resolves. **Limitation (shown):** a request deleted after cut 1 is back (open), and a proposal withdrawn after cut 1 is active again. An exact-cut restore cannot reconstruct changes made after its cut. Those must be reapplied from the operations record.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| B7   | **Passed (rehearsal), focused.** On the restored target without a keyring: a first-execution refresh and a replace are refused (`strategy-requests-unavailable`), leaving rows, receipts and budget counters unchanged. The same refresh succeeds once the keyring is back, and its receipt then replays without a keyring. Close, reopen, extend, delete and a close replay work without key material.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Observations (by design, no change):**

- `strategy_enabled()` accepts `ready` and `disabled`, so a restored, still `disabled` installation already resolves Strategy links (Cloud Teams writes stay paused). `restore-blocked` and `fenced` refuse.
- The daily write budget (10 per kind) is part of the restored state and counts moderation commands. The rehearsal hit it twice and moved the remaining steps to other synthetic accounts.
- **Expired-request recovery: not directly exercised, not claimed as passed.** Expired requests could not be produced: the expiry guard refuses a past expiry on a live installation, and the minimum window is 7 days. A restore carries `expires_at` unchanged, so derived expiry follows the clock.

### Phase 4: deployed rehearsal (2026-12-12)

Owner-authorized, isolated, synthetic. Candidate deployed: `13aac67` (activation provenance `23e2034`; recovery correction `6dfc632`; the synthetic activation record was not changed). Production, its firewall, its database and the original project were not touched.

**Resources.**

- **Vercel:** disposable project `edenforge-p10b-rehearsal` (Hobby; no Git connection), deployed from `git archive 13aac67` (tar sha256 `554c06c0…`). The files `.vercelignore` excludes were removed from the upload directory, together with `.vercelignore` itself, because the CLI drops the negated `public/data/characters.v1.json` (§2.0 runbook note; first deployment failed on it).
- **Deployments (3 of 6):** one failed build; RB `dpl_Mwxi4cMa1eDVf4Z6msubCxg1BDkY` (flag unset); RC `dpl_H6Dq2pf3gF7241JrKeyvhzEapqxE` (`EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT=1` as `--build-env` and `--env`).
- **Configuration:** eight project-scoped production variables (runtime-role URL of `edenforge_p10b_rec_source`, N1 Managed Auth, keyring, `EDENFORGE_REQUEST_CSP=enforce`). One rate-limit rule, one N1 trusted domain.
- **Neon:** one child branch of N1 with one compute, for the capture. No other database, branch or project. Cost: none (Hobby, Neon free plan; no plan change).

**Access.** Deployment URLs are protected (302, Standard Protection). Hobby cannot protect the production alias. It was public, under the authorized conditions, for the length of the rehearsal. At the end the project was **paused** (alias 503).

**B14r on the deployed RC: passed, 67/67.**

- **Environment:** Chromium 159 headless, desktop viewport, Windows host. This is not a real device or assistive-technology check.
- **UI:** navigation and direct loads.
- **Same-origin calls:** the mutating flows used the requests the client makes, sent from inside the page with the real session cookie.
- **Passed:**
  - Managed Auth: accounts A and B;
  - Collection sharing: link created (201), page renders for a visitor;
  - Cloud Team Builder;
  - Team Sharing: publish, `/t` direct load, B copies;
  - failed OAuth callback: `/auth/complete` → `/?auth=error` with its message;
  - Request: preview, create with a video, link on the deployed origin;
  - public `/r` resolution from the real database;
  - B's contribution; hide, restore and seen;
  - Save to my teams: `created`;
  - account switch: the other account sees none of A's teams;
  - sign-out: 401 afterwards;
  - client transitions `/` → `/requests` → `/teams` → `/`;
  - enforced CSP: no report-only header, no `vercel.live`, `frame-src` is youtube-nocookie only, no violations;
  - no YouTube request or frame before Play; Play creates `youtube-nocookie.com/embed/…?start=75` with the designed sandbox.
- **Script corrections:** two expectations in the first run were wrong in the script, not in the app: share create answers 201, and the message uses a typographic apostrophe. Both were corrected against the deployed page.

**Latency (no thresholds).**

- **Method:** 15 samples per route with curl, a fresh TLS connection each time, from Colombia to the edge (`gru1`), function in `iad1`, database N1 `us-east-1` (pooler).
- **Measure:** "after TLS" ≈ edge + function + database. Second series, p50 / p95, in ms:

  | Route                                            | After TLS p50 / p95 (ms) |
  | ------------------------------------------------ | ------------------------ |
  | Resolver                                         | 141 / 267                |
  | Requester overview                               | 176 / 274                |
  | Proposal list                                    | 182 / 216                |
  | Save to my teams, existing copy                  | 203 / 580                |
  | Save to my teams, new copy (first series, n = 2) | 279                      |
  | Static asset (edge only)                         | 92 / 225                 |

- **Network:** the client's TLS handshake added 140–390 ms. The first series ran 2–3× slower end to end because of client network variance.
- **Cold vs warm:** a cold start could not be isolated (Fluid Compute reuses instances). The first call per route was within the warm range.
- **Database time:** not separable on the deployment. The database cost of these operations is the §8 P10-B measurement.

**FW: passed** (rule `Resolve share links`: POST `/api/shares/resolve` OR POST `/api/strategy-requests/resolve`, 30 / 60 s, key `ip`, fixed window).

- **Limit:** in one isolated window, 15 + 15 requests reached the app. Then both paths answered 429, 5 + 5 in the burst and 10 + 10 afterwards.
- **No app invocation:** Vercel function logs for the window hold exactly the 30 allowed requests and none of the 30 denied.
- **No database work:** the 23-table fingerprint and control row were identical before and after the denied requests. `xact_commit` rose only by the fingerprint's own baseline. `pg_stat_statements` was not installed (no schema change).
- **Contract:** `429`, `x-vercel-mitigated: deny`, `cache-control: private, no-store, max-age=0`, JSON `{"error":{"code":"429","message":"Too Many Requests","id":…}}`, no `Retry-After`.
- **Unrelated routes, at the limit:** `/`, `/requests`, `/r`, GET on both resolvers (405), POST `/api/team-shares/resolve`, `/api/account`. None was limited.
- **Rollback:** the rule was edited to Group 1 only and published inside the same window. Strategy resolves reached the app 6.5 s later while shares stayed 429. The combined rule was then restored and verified (31st Strategy resolve 429).

**B6: passed** (RC → RB → RC on the alias).

- **Rollback:** `vercel rollback` to RB, which was the immediately previous production deployment; no deployment was created in between.
- **Under RB:**
  - alias → `dpl_Mwxi…`;
  - no Requests in the rendered navigation;
  - `/requests` 200 with the not-found content and `noindex, nofollow` (F-P10B-01);
  - overview and resolver 503;
  - Collection, its share link, Cloud Team Builder and the Team Sharing link work.
- **Return:** `vercel promote` RC.
  - alias → `dpl_H6Dq…`;
  - the same request link resolves and the overview lists it;
  - `autoAssignCustomDomains` is back to `true` (updated by `system`). Its value during the rollback was not captured.
- **Data:** the 23-table fingerprint and control row were byte-identical under RC, RB and RC again.

**Genuine Neon capture: passed.**

1. **Writers stopped:** the Vercel project was paused.
2. **Source quiet and valid:** fingerprint identical across 30 s; no other active backend; `ready`, capability 4, unfenced, cut 2.
3. **Custody confirmed** (source matches).
4. **`cut-issue`:** cut 3. Only the control row changed.
5. **Child branch:** `br-steep-pine-av6wvr8a` with endpoint `ep-super-boat-avdns6zx`, created from N1 after the cut.
   - A distinct endpoint and timeline (same system identifier).
   - Same `source_id` and generation, cut 3.
   - 23 tables byte-identical to the parent at the cut.
6. **Capture:** `backup` and `fence-ledger` on the clone (now `fenced`).
   - `cut-issue` on the clone is refused ("Only an open recovery source can be issued a cut identity").
   - `checkpoint`: "Cut 3 is the latest verified checkpoint". Custody checkpoints went from 2 to 3.
   - Independent custody copy 5 verified byte-identical.
7. **Parent:** `ready` and unfenced. It is unchanged since the cut, and differs from before the cut only in `cut_sequence`.
8. **Clone compute:** suspended. No application serves the clone.

The Phase 3 restore evidence covers restoring such a pair.

**Phase 4 gate status (rehearsal only; evidence `13aac67` plus this commit).**

| Gate                      | Status                                  |
| ------------------------- | --------------------------------------- |
| B14r                      | **Passed**                              |
| FW                        | **Passed**, including no database spend |
| B6                        | **Passed**                              |
| B10/B13 capture procedure | **Passed** on a genuine branch clone    |
| Latency                   | Sampled                                 |

Still owner-dependent:

- backup-key and keyring copies (B8);
- real-device and assistive-technology checks;
- live custody (B9);
- writer pause (B12);
- release provenance (B11);
- live firewall (FW-p);
- migration and activation (B3m, B15);
- post-release checkpoint (B13).
