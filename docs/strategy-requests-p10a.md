# Strategy Requests P10-A — release hardening and integrated verification

P10-A hardens the release and verifies the integrated product. It ships no feature and changes no environment. P10-B covers the rehearsals and P10-C the authorized staged Production release.

- **Baseline:** `main` at `95aa0d6b1328e3a69a6c75f71dd98ea9c07767b4` (tree `e0f3a48`), the P9b merge.
- **Candidate:** the head of `feat/p10a-release-hardening`.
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

| Gate                                                                                                                                                       | Existing evidence (SHA)                                                     | Still applicable   | Missing                              | Environment                                                                                 | Planned verification                                     | Blocking                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------- |
| Static checks (typecheck, lint, unit, catalog, build)                                                                                                      | every increment                                                             | yes                | —                                    | local                                                                                       | §2 **PASS** at the baseline and the candidate            | yes                                      |
| P5 requester lab (mocked)                                                                                                                                  | 571 at `92cad94`                                                            | yes                | —                                    | local                                                                                       | §2 **PASS** 571/571                                      | yes                                      |
| P6 public page (mocked, report-only and enforced CSP)                                                                                                      | 758/engine at P6                                                            | yes                | WebKit/Firefox engines not run here  | local                                                                                       | §2 **PASS** Chromium 831 + 831, seam 42                  | yes                                      |
| P6 real HTTP rehearsal (`test:strategy-public-rehearsal`)                                                                                                  | 82 at P6                                                                    | yes                | rerun on the candidate               | disposable EdenForge-QA branch                                                              | P10-B                                                    | yes                                      |
| P7 + P8-B journeys (mocked)                                                                                                                                | 447 at P8-B                                                                 | yes                | —                                    | local                                                                                       | §2 **PASS** 502/502                                      | yes                                      |
| P8-A UI lab (mocked)                                                                                                                                       | 117 subset at P8-B                                                          | yes                | —                                    | local                                                                                       | §2 **PASS** 912/912 (320/390/768/1440)                   | yes                                      |
| P9a journey (mocked)                                                                                                                                       | 460 at `92cad94`                                                            | yes                | —                                    | local                                                                                       | §2 **PASS** 460/460, candidate 466/466 (adds P10-A perf) | yes                                      |
| P9b journey (mocked)                                                                                                                                       | 348 at `1181708`                                                            | yes                | —                                    | local                                                                                       | §2 **PASS** 348/348                                      | yes                                      |
| Real-DB Strategy Requests suites (`test:strategy-p3`, `-p4`, `-p9b`, `-recovery`, `-http`)                                                                 | P3/P4 at their merges; P9b 13 sections at `27c0861`; R1 additions never run | yes                | all, on the candidate                | disposable EdenForge-QA branch (`rapid-dream-09531232`) with the harness marker             | owner-approved branch, then run and delete               | yes, **BLOCKED**                         |
| Operator takedown (`test:strategy-takedown`, new)                                                                                                          | —                                                                           | new                | real-DB run                          | same                                                                                        | same                                                     | yes, **BLOCKED**                         |
| Cloud Collection, sharing API, deletion, recovery (`test:db`, `test:cloud-api`, `test:sharing-api`, `test:deletion`, `test:sharing-copy`, `test:recovery`) | R0 1/1 each (disposable branch, deleted) and 2.0 release                    | yes                | rerun on the candidate (RB matrix)   | disposable branch                                                                           | P10-B B1                                                 | yes, **BLOCKED**                         |
| **Cloud Team Builder browser suites** (`cloud-workspace-*`, `team-sharing-flows/states`, `run.mjs` four scripts)                                           | never run during P9                                                         | yes, **mandatory** | all                                  | development Auth plus a database (`serve.mjs`, `serve-sharing.mjs`, `prepare-sessions.mjs`) | §3                                                       | yes, **BLOCKED**                         |
| Guest Team Builder browser suites                                                                                                                          | earlier releases                                                            | yes                | —                                    | local `next start`                                                                          | §3 **PASS** 6 of 7; 1 stale (pre-existing)               | yes                                      |
| Security review against the approved contracts                                                                                                             | P3–P9 reviews                                                               | yes                | CSP coverage of `/requests`          | —                                                                                           | §4                                                       | F-P10A-1: owner decision                 |
| Firewall rule for `/api/strategy-requests/**`                                                                                                              | none (only resolver rule for `/api/shares/resolve`)                         | yes                | the rule                             | Vercel (P10-C)                                                                              | §5, prepared, not created                                | yes (P10-C)                              |
| Operator takedown                                                                                                                                          | none (only account purge)                                                   | yes                | command                              | —                                                                                           | §6, implemented                                          | yes                                      |
| Accessibility and UX                                                                                                                                       | P5–P9b journeys                                                             | yes                | contrast never measured; P9b backlog | local                                                                                       | §7                                                       | no blockers found                        |
| Performance                                                                                                                                                | S1a (CPU), S1b (DB, Lab)                                                    | yes                | candidate client measurements        | local; DB part needs a branch                                                               | §8                                                       | no regression found; DB part **BLOCKED** |
| §12 gates, rollback, recovery v4, keyring, custody, cut issuance                                                                                           | P2a/P2b records; 2.0 release record                                         | yes                | rehearsals on the release candidate  | Production clone, Preview, owner                                                            | §9, P10-B                                                | yes                                      |

## 2. Integrated regression baseline

The commands were discovered from `package.json` and the harness headers, and run one at a time in an isolated worktree.

| Check                             | Command                                                | Baseline `95aa0d6`                                           | Candidate                                   |
| --------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------- |
| Typecheck                         | `pnpm typecheck`                                       | PASS                                                         | PASS                                        |
| Lint                              | `pnpm lint`                                            | PASS, 0 errors, 2 old warnings (`scripts/verify-catalog.ts`) | same                                        |
| Unit                              | `pnpm test`                                            | PASS 367/367                                                 | PASS 369/369                                |
| Catalog                           | `pnpm catalog:verify`                                  | PASS                                                         | PASS                                        |
| Build                             | `pnpm build`                                           | PASS                                                         | PASS                                        |
| P5 requester lab (mocked)         | `node tests/browser/run-requester-lab.mjs`             | PASS 571/571                                                 | not affected                                |
| P6 public page (mocked, Chromium) | `pnpm test:strategy-public`                            | PASS 831 report-only + 831 enforced                          | not affected                                |
| P6 seam                           | `pnpm test:strategy-public-seam`                       | PASS 42/42                                                   | not affected                                |
| P7 + P8-B (mocked)                | `node tests/browser/run-strategy-contribution.mjs`     | PASS 502/502                                                 | not affected                                |
| P8-A UI lab (mocked)              | `node tests/browser/run-strategy-ui-lab.mjs`           | PASS 912/912                                                 | not affected                                |
| P9a (mocked)                      | `… --script=tests/browser/strategy-review-journey.mjs` | PASS 460/460                                                 | PASS 466/466 (adds the P10-A perf scenario) |
| P9b (mocked)                      | `… --script=tests/browser/strategy-save-journey.mjs`   | PASS 348/348                                                 | PASS 348/348                                |

The Collection import, export and sharing flows, Guest Collection, Guest Team Builder and Team Sharing resolution are covered by the unit suite and by the mocked and Guest browser suites above. Their **real-environment** coverage belongs to the blocked rows in §1 and §3.

## 3. Cloud Team Builder and existing features

**Guest Team Builder** (`node tests/browser/serve-guest.mjs`, `playwright-cli run-code`, synthetic `localStorage`, candidate build):

- **PASS:** `concurrency-recovery`, `keyboard-sidekicks-library`, `navigation-isolation`, `responsive-sheets`, `skip-link`, `preview-smoke`.
- **FAIL, pre-existing:** `team-builder-signed-in-synthetic`. It waits for "Ownership unknown" after fabricating a signed-in session with `cloud: true`. It fails identically on R2.0 (`ca650d3`, built and run here). The script predates Cloud Teams: a signed-in account now gets the Cloud Team Builder rather than the guest library. This is not a P10-A or Strategy Requests regression. It is recorded as a stale suite to rewrite or retire; nothing was changed.

**Cloud Team Builder, real environment: BLOCKED.** This is a mandatory release gate. It covers Cloud Collection, Cloud Team Builder, account switching and sign-out, ownership and team edits, Team Sharing publish, resolve, revoke and copy, and the failed OAuth callback. It was not run, and no mocked suite stands in for it.

- **What the suites need:** a candidate built with development Managed Auth (`tests/browser/serve.mjs --build` or `serve-sharing.mjs --build`), synthetic accounts from `prepare-sessions.mjs`, and a database.
- **What the local files point at:** `.env.auth-development.local` and `.env.neon-development.local` point at the original EdenForge project's development endpoint. This task is not authorized to use that project.
- **What the authorized lab has:** EdenForge-QA (`rapid-dream-09531232`) has only its `main` branch and no Managed Auth.
- **Owner decision O2:** either authorize a run against the existing development Auth and development database for these suites (synthetic accounts, no Production), or authorize provisioning Neon Auth on a disposable EdenForge-QA branch.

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
| **CSP coverage**                                  | **F-P10A-1, LOW, owner decision.** See below.                                                                                                                                                                                                               |
| Quotas                                            | Unchanged. The P9a note on moderation exhausting the requester's daily budget remains a product question for the owner.                                                                                                                                     |

**F-P10A-1: the route-scoped CSP covers `/r` but not `/requests`, which now renders players.**

- `next.config.ts` attaches the request CSP to `/r` only. D-S2-1 (§22.1) asks for it "on routes that render players".
- P8 and P9 added the proposal reader, which renders `VideoCard` on `/requests` (requester review) and in My contributions. A Play there creates the `youtube-nocookie` iframe in a document with no CSP. The iframe's own sandbox, referrer policy and allow-listed source hold.
- This is not fixed in P10-A, because the smallest correct fix is not a header line:
  - A CSP belongs to a document. `/requests` is normally reached by a client transition from the app shell, so a header on `/requests` would only protect full loads.
  - It would also follow the user out of `/requests` into every other route.
  - The `jitless` zod setting that keeps the policy free of violations is scoped to `/r`.
- Two options for the owner (decision **O3**):
  - (a) Extend the route-scoped CSP to the whole application document, report-only first, then measure and enforce. This is a deliberate change to the "no global CSP" decision.
  - (b) Amend D-S2-1 so the CSP gate covers the public page `/r`. The signed-in readers would rely on the iframe attributes, which are tested (D-S2-1 §22.2 items 3–4).
- Gate (6) of §12, "CSP enforced in Preview", still needs `EDENFORGE_REQUEST_CSP=enforce` on the Preview build. It is set nowhere today.

**F-P10A-2, LOW, fixed:**

- **Defect:** a Vercel firewall 429 has no JSON body, and the private client read it as `unexpected`.
- **Fix:** `failureCode` (`src/features/strategy-requests/commands.ts`) maps a body-less 429 to the existing `rate-limited` transport code ("Too many attempts. Try again in a minute."). The API's own codes are unchanged.
- **Regression:** `tests/strategy-requests-p10a.test.ts`.
- **Before:** an edge 429 showed the generic failure. **After:** the rate-limit message is shown and the command is treated as a definite refusal. That is correct, because an edge-refused command never ran.

`copy-missing` (P9b) has no client wording and falls back to the generic message. It only arises when a marker is sent without a copy, which the client never does. Recorded, not changed.

## 5. Platform protection: firewall rule (prepared, not created)

The live state was read with `vercel firewall status` and `vercel firewall rules list`. The MCP firewall read is not authorized for this connection. Firewall enabled, 2 custom rules, Bot Protection off, BotID "Basic", Attack Mode off.

Proposed for P10-C, to be created disabled, reviewed, then enabled and published only with the owner's authorization after RC is live:

```
vercel firewall rules add "Strategy Requests API" --no-enable \
  --condition '{"type":"path","op":"pre","value":"/api/strategy-requests"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 120 \
  --rate-limit-keys ip --rate-limit-algo fixed_window --yes
vercel firewall rules add "Strategy Requests resolve" --no-enable \
  --condition '{"type":"path","op":"eq","value":"/api/strategy-requests/resolve"}' \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 30 \
  --rate-limit-keys ip --rate-limit-algo fixed_window --yes
```

| Aspect               | Decision                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope                | The prefix `/api/strategy-requests`, which covers all eight route files. `/r` and `/requests` are page shells; their data comes through the API.                                                                                                                                                                                    |
| Resolver             | 30 POST per minute per IP: the same shape as the live `Resolve share links` rule, which is already proven on Production. The public page resolves once per load (`staleTime: 0`, no refetch on focus).                                                                                                                              |
| General limit        | 120 per minute per IP. A requester navigation makes at most 4 reads (overview, unread, proposals, contributors) with a 15 s `staleTime`, plus one command per action, so fast review stays under about 30 per minute. 120 leaves 4× headroom for shared NAT. This is not a product quota.                                           |
| Failure behaviour    | The edge returns 429 before the function runs: nothing reaches the database and no budget is spent. The public page already shows `rate-limited`; with F-P10A-2 the private client does too.                                                                                                                                        |
| Database quotas      | Independent layers. The firewall bounds per-IP rate before compute. The database bounds per-account totals that changing IP cannot evade: 5 open and 30 retained requests, 40 active proposals per request, 3 per contributor, 10 request and 20 proposal writes per day, 256 receipts. A rate-limited call consumes none of these. |
| Verification (P10-C) | On a disposable deployment: request 31 to the resolver and request 121 to the API within one minute return the edge 429. No load test on the live site.                                                                                                                                                                             |
| Rollback             | `vercel firewall rules disable "<name>"`, then `vercel firewall publish --yes`.                                                                                                                                                                                                                                                     |
| Write pause          | `Release 2.0 write pause` (deny writes on `/api/`) already covers these routes. Add both paths to the writer list that is tested from outside (P10-B B12).                                                                                                                                                                          |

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
- `tests/strategy-requests-takedown.integration.ts` (`pnpm test:strategy-takedown`, real database) covers close semantics, delete with proposals and a block, tombstone and no re-create, other rows byte-identical, unknown id, and the runtime role refused. **BLOCKED:** it needs the same disposable EdenForge-QA branch as P4/P9b. It typechecks and is reviewed, but has not been executed.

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

- **Database latency, write concurrency, receipts and storage (S1b areas 1–5 and 7, `measure:storage`): BLOCKED.** They need `.env.s1b.local` and a disposable branch.
- Save and marker settlement and query invalidation are only exercised against mocked answers, so they are checked for correctness rather than timed. Their database cost is part of the S1b rerun.

## 9. P10-B readiness

**Builds and states:**

- **R2.0** is live `ca650d3`.
- **RB** has never been released on its own: P2a (`5d95f58`) was merged into P2b (`e0e150b`) and everything after it. The candidate runtime accepts capabilities 3 and 4 (`src/server/db/capability.ts`) and keeps Strategy Requests absent without the flag, so it satisfies the RB definition of §12. **Owner decision O1:** name the RB SHA. Recommended: the release candidate itself, deployed without the flag, so that one artifact is soaked, rolled back to and audited. `5d95f58` is not recommended, because it lacks every fix since P2b.
- **RC** is the same SHA with the flag added at gate 6.
- **S3** is Production today (journal 13, capability 3). **S4** applies `0013`–`0015` (three migrations, where the plan names one). **S4A** follows `strategy-requests activate`.
- Recovery code changed after P2b (custody, provenance, `teams.ts`; `git diff e0e150b..HEAD -- src/server/db scripts/recovery.ts`), so every recovery rehearsal must run on the candidate.

| #   | Gate                                                                              | Existing evidence                                                                                                | Missing                                                                                                             | Environment                               | Planned verification                                                                                                                                           |
| --- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | RB × S3/S4/S4A compatibility suites                                               | P2a/P2b matrix; P4 rerun without two historical suites                                                           | rerun on the candidate, plus `team-sharing-foundation` and `-legacy-restore` (need `EDENFORGE_HISTORICAL_CHECKOUT`) | disposable QA branch                      | `test:db`, `test:cloud-api`, `test:sharing-api`, `test:deletion`, `test:sharing-copy`, `test:recovery`, Cloud Teams suites on S3, S4 and S4A with request rows |
| B2  | R2.0 × S4 fail-closed (not rollback evidence)                                     | `test:historical-p2` pinned at `ae4b76f` + `ca650d3`                                                             | rerun on the final migrations                                                                                       | QA branch + checkouts                     | `pnpm test:historical-p2`                                                                                                                                      |
| B3  | Migration and activation commands                                                 | `db:migrate`; `scripts/recovery.ts strategy-requests init-custody / activate / cut-issue / rotate-after-restore` | rehearsal on a Production-shaped clone                                                                              | owner-authorized Production clone         | migrate 13 → 16, `db:verify`, `init-custody`, `activate`                                                                                                       |
| B4  | Recovery v4, pre-activation clone rehearsal                                       | P2b record, S1b area 7                                                                                           | on the candidate                                                                                                    | clone + empty target                      | v3 pair into a not-activated capability-4 target; custody record                                                                                               |
| B5  | Recovery v4, post-activation clone rehearsal                                      | same                                                                                                             | on the candidate                                                                                                    | same                                      | v4 pair with deleted, withdrawn, replaced, hidden and blocked cases; v3 refused after activation; `--older-cut` + `rotate-after-restore`                       |
| B6  | Rollback RC → RB → RC with Strategy Requests disabled, on S4 and S4A              | none on the candidate                                                                                            | all                                                                                                                 | Preview or local `next start` + QA branch | RB serves Collection, Cloud Team Builder and Team Sharing end to end with request rows present; request rows byte-identical (§19.4)                            |
| B7  | Lost keyring variable and rotation drills                                         | §9.4 token proof (P2b)                                                                                           | drill                                                                                                               | Preview + disposable DB                   | variable removed: resolve works, re-copy refused, Replace works; rotation with the old key retained                                                            |
| B8  | Second copy of the backup key; owner-confirmed keyring copy                       | pending since 2.0 (runbook §12.3)                                                                                | owner action                                                                                                        | owner terminal / password manager         | written confirmation                                                                                                                                           |
| B9  | Authoritative active-installation custody verification                            | custody code (P2b)                                                                                               | procedure                                                                                                           | Production read + owner                   | verify the current custody copy before activation                                                                                                              |
| B10 | Safe cut issuance (gate 8)                                                        | `cut-issue`                                                                                                      | operator confirmation                                                                                               | live source only                          | issue → clone → backup and fence the clone → `checkpoint`                                                                                                      |
| B11 | Managed Auth and release provenance                                               | v0.3.5 / 2.0 smokes; activation reads a clean checkout SHA                                                       | deployed provenance for RC                                                                                          | Production                                | deployed file hashes against the commit (as in 2.0 §11)                                                                                                        |
| B12 | Writer pause                                                                      | disabled `Release 2.0 write pause` rule                                                                          | add the Strategy Requests paths to the tested writer list                                                           | Production firewall (owner)               | every writer path returns the edge deny; quiet database                                                                                                        |
| B13 | Post-release recovery checkpoint                                                  | 2.0 post-Sharing checkpoint                                                                                      | v4 checkpoint                                                                                                       | Production clone                          | production-release §2 with v4 tooling                                                                                                                          |
| B14 | Smoke incl. Collection sharing and failed OAuth callback; CSP enforced in Preview | P6 local; 2.0 smoke lacked both items                                                                            | Preview + Production smoke; F-P10A-1 decision                                                                       | branch Preview with development Auth      | production-release §4 plus Strategy Requests                                                                                                                   |

**Mandatory Production sequence** (unchanged, not executed):

1. RB on S3, then soak.
2. Pre-migration checkpoint.
3. `0013`–`0015` → S4. From this step on, RB is the rollback target.
4. RC with the flag off.
5. B1–B14.
6. `activate` and enable the flag (S4A).
7. Post-release checkpoint.

R2.0 is never a functional rollback target after step 3.

## 10. Owner actions and resources for later stages

- **O1:** name the RB SHA (recommendation in §9).
- **O2:** authorize the Cloud Team Builder real-environment run (§3).
- **O3:** decide the CSP scope for signed-in players (F-P10A-1).
- **O4:** approve one disposable EdenForge-QA branch for the real-database suites: P3, P4, P9b including its R1 additions, recovery, takedown, the S1b rerun, and the P6 real HTTP rehearsal. Delete it after the run.
- **O5:** second backup-key copy and keyring copy (B8).
- **O6:** decide whether moderation keeps sharing the requester's daily budget (P9a note).
- For P10-C: a Production clone branch, the firewall rules of §5, `EDENFORGE_REQUEST_CSP=enforce` on the Preview build, and real devices for D-S2-1 items 6–7.
