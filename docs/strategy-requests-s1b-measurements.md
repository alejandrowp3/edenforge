# Strategy Requests — S1b database measurements

> **Retired 2026-12-14.** EdenForge-Lab was deleted, so the `measure:s1b:*` commands below are unavailable.
> The figures remain as historical evidence.

Status: evidence. This note measures the merged P2 primitives (baseline
`ae4b76ffed977ae8a88545555ca303d070465498`) against synthetic data on disposable
Neon computes. **No limit, migration, constant, route or P2 file is changed**, and no
optimization is implemented here; section 10 only proposes. P3 and P4 are merged in
`main`, but this run deliberately keeps the original S1b baseline so the numbers stay
comparable. Measurements over the HTTP layer and the P4 contracts are a second,
independent stage (section 12) and are not started here.

Protocol: §6 of `docs/strategy-requests-s1a-measurements.md`. Decision record that
frames the limits: `docs/strategy-requests-technical-plan.md` §21 (D-S1a-1).

Everything is synthetic. No Production data, no real accounts, no persistent
Development database and no P3/P4/P5 resource was used. Raw results contain no
credentials or connection strings (checked by scan before every commit).

## 1. Read this first: what these numbers can and cannot say

- **The client was a Windows laptop, not a function in `us-east-1`.** One network round
  trip is ≈ 100 ms (`select 1`, p50 97–100 ms), and an empty application session
  (`withCollectionSession` preamble, no operation) costs ≈ 490 ms. End-to-end latency is
  therefore network-dominated: the typical-payload operations in section 3 sit between
  390 and 640 ms at p50 while the database spends **0.4 to 10 ms** of it. That range is
  not a ceiling for this report: the ceiling-size proposal list (908 ms p50, 1.07 s p99),
  large resolves (481 ms p50, 858 ms p99), the tails of several cells (p99 up to 1.06 s)
  and every contended operation in section 4 (1.5 to 4.6 s p50 at 20 to 50 contributors)
  exceed it. Server time is measured separately
  (`clock_timestamp()` before and after the call, inside one statement) and is the
  number that transfers to other deployments. End-to-end numbers do not.
- **0.25 CU, fixed, scale-to-zero disabled** (`suspend_timeout_seconds: 0`) on both
  computes. Free plan. That is a small compute: it ran out of memory under 50
  simultaneous direct connections (section 4).
- **Two environments.** Areas 1 and 2 ran on the original project's disposable branch.
  The project then reached 95% of its storage quota, that branch was deleted, and the
  rest ran on an independent free project, EdenForge-Lab (section 2.2). A control
  measurement compares both.
- **Synthetic payloads compress better than real ones.** Stored sizes in section 7 are
  PostgreSQL TOAST sizes of generated JSON; real player text may compress less.
- **Fixtures were seeded directly** by the owner role with the maintenance capability
  (never on a measured path); every runtime measurement went through the P2 primitives
  via `withCollectionSession`, the application's own session path.
- Nothing here validates product quota policy or predicts adoption.

## 2. Environment and code

### 2.1 Code

| Item                 | Value                                                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2 baseline          | `ae4b76ffed977ae8a88545555ca303d070465498`                                                                                                                                  |
| Migration            | `0013_strategy_requests_foundation`, file SHA-256 `17f37d9965eb3626be268e3a2e3715dd9915af67c6b7ed672c020a0af8cd8678`                                                        |
| Measurement code     | tag `s1b-p2-baseline` (commit `c949c2f`): the P2 code and schema plus the S1b scripts and the hardened guard. The PR branch carries the same harness for review.            |
| Runtime              | Node 24.22.1, `@neondatabase/serverless` Pool over WebSocket (the application's own driver)                                                                                 |
| Files changed by S1b | none of the application: the S1b diff against `main` touches only evidence, this report, `package.json` measurement scripts, `scripts/measurements/s1b/` and its guard test |

**S1b measured the P2 baseline, not the current P4 implementation.** Migration 0015
revokes direct runtime execution of the submission primitive and P4 submits through its
contributor commands, so the primitives measured here are not the ones P4 exposes. The
harness therefore refuses to run on any checkout whose migrations are not the baseline
(`0013`, file hash above), before it opens a connection; see section 13 for the
historical tag.

Each result file records its own `environment` block with the HEAD SHA, migration SHA,
compute, PostgreSQL version and connection mode.

### 2.2 Computes

| Item              | Original (areas 1, 2)                             | EdenForge-Lab (control, areas 3, 4, 5, 7)        |
| ----------------- | ------------------------------------------------- | ------------------------------------------------ |
| Project           | EdenForge (shared), branch child of `development` | independent free project, branch child of `main` |
| Region / Postgres | aws-us-east-1 / 17                                | aws-us-east-1 / 17.12                            |
| Compute           | 0.25 CU fixed, release 17887                      | 0.25 CU fixed, release 17887                     |
| Proxy host        | `c-15`                                            | `c-11`                                           |
| Scale to zero     | disabled (timeout 0)                              | disabled (timeout 0)                             |
| History retention | 6 h                                               | 6 h                                              |
| Initial data      | branched copy of Development                      | none; initialized from the migrations            |
| Raw reference     | `infrastructure-original.json`                    | `environment-comparison.json`                    |

Connection modes: **pooled** (`-pooler`, the runtime default) and **direct**, with the
same `Pool` and drizzle configuration; only the host differs.

**Control measurement** (`latency-control-lab.json` vs `latency.json`, cell
pooled/typical, N=100 vs 200, same client, same code): end-to-end p50 differs by +2.0%
to +3.8% (network noise, p50 `select 1` 96.8 ms vs 99.6 ms). **Server-side p50 was 27–32%
higher on the Lab** (for example `create` 1.76 → 2.25 ms, `resolve` 0.46 → 0.58 ms,
proposal-list plan 0.70 → 1.49 ms), 0.1–0.8 ms in absolute terms. This is an
**observed difference in one control cell** (one operation set, N=100 against N=200,
one session), not a guaranteed bound: it does not establish that the Lab is slower in
general, that the original compute would stay faster, or by how much the other cells
would differ. Lab server-time figures are reported as measured and should be read with
that difference in mind; end-to-end figures were within 2–4% of the original. The cause is
not known (a different physical compute and a cold branch are both candidates).

## 3. Area 1 — Read/write latency through the P2 primitives

Raw: `latency.json` (original compute). 200 samples per operation after 20 discarded;
percentiles p50/p95/p99 by nearest rank. Server = database time only; e2e = client
wall time including the session preamble.

Payload tiers (compact JSON): **typical** snapshot 20,014 B / proposal 5,163 B;
**large** 159,995 B / 31,866 B; **ceiling** 335,081 B / 88,666 B. The ceiling tier is
the largest valid payload the generator could build from the demo catalog. It is below the
**512,000-byte application snapshot limit** (`limits.snapshotBytes`), which is not
reached by any measurement here, and just below the 98,304-byte proposal limit of D-S1a-1
(88,666 B). The database has its own, separate backstops (snapshot text ≤ 524,288 B,
proposal content ≤ 131,072 B), which sit above the application limits and are not the
limits a user meets first. Operations at the full 512,000-byte snapshot were not
measured and should not be extrapolated from these tiers: create and refresh server time
did not scale linearly with bytes between the large and ceiling tiers.

| Operation (pooled)                        | Tier    | e2e p50 / p95 / p99 (ms) | Server p50 / p95 / p99 (ms)   |
| ----------------------------------------- | ------- | ------------------------ | ----------------------------- |
| Floor: `select 1`                         | —       | 96.8 / 104.6 / 388.7     | —                             |
| Floor: empty application session          | —       | 487.0 / 502.3 / 681.4    | —                             |
| Create request                            | typical | 586.7 / 607.3 / 615.2    | 1.76 / 1.99 / 3.90            |
|                                           | large   | 595.5 / 622.2 / 635.0    | 6.83 / 7.83 / 8.66            |
|                                           | ceiling | 596.9 / 652.9 / 914.1    | 7.21 / 7.71 / 8.13            |
| Resolve token digest (valid)              | typical | 389.7 / 405.5 / 416.9    | 0.46 / 0.49 / 0.52            |
|                                           | large   | 480.6 / 648.1 / 858.4    | 1.49 / 1.65 / 2.41            |
|                                           | ceiling | 392.7 / 494.8 / 572.6    | 1.03 / 1.12 / 1.41            |
| Snapshot refresh                          | typical | 582.5 / 606.2 / 624.8    | 1.99 / 2.26 / 2.98            |
|                                           | large   | 601.3 / 621.4 / 830.3    | 8.93 / 10.80 / 12.45          |
|                                           | ceiling | 597.4 / 622.8 / 637.7    | 9.42 / 10.31 / 12.57          |
| Submit proposal                           | typical | 582.6 / 605.0 / 694.8    | 1.40 / 1.67 / 2.27            |
|                                           | large   | 588.7 / 611.5 / 621.1    | 2.79 / 3.21 / 3.86            |
|                                           | ceiling | 582.7 / 602.6 / 613.5    | 3.52 / 3.80 / 4.18            |
| Read model: proposal list (RLS)           | typical | 589.9 / 616.1 / 649.9    | 0.70 / 0.77 (EXPLAIN ANALYZE) |
|                                           | ceiling | 908.4 / 1016.0 / 1068.6  | (3.55 MB response)            |
| Read model: request detail, author status | typical | 580.8 / 592.9 (p50)      | not isolated                  |

Pooled vs direct (typical and ceiling) differ by less than the network noise: for
example create typical 586.7 vs 596.1 ms p50, server 1.76 vs 1.78 ms. Fresh connection
establishment is ≈ 381 ms p50 pooled and ≈ 394 ms direct (40 samples each; includes TLS
and WebSocket setup from this client). No operation failed in any cell. No statement
exceeded 100 ms.

Findings:

1. **Database time is small and grows with payload bytes, not with row counts.** Create
   and refresh go from ≈ 2 ms (typical) to 7–9 ms (large and ceiling), because the
   snapshot is rewritten and re-validated; submit stays at 1.4–3.5 ms.
2. **The proposal-list read model is a payload problem.** Its server time is under
   1 ms, but the ceiling list is a 3.55 MB response and costs ≈ 320 ms more end to end
   than the typical one (214 KB).
3. The read models here are an approximation made from the RLS policies and the definer
   functions, because the endpoints did not exist when the protocol was written. They are
   **not** the P4 contracts: P4 serves proposals through `strategyRequestProposals`
   (`src/server/strategy-requests/review.ts`, `proposalPageSize = 40`, filters
   `all`/`new`/`hidden`), contributors through `strategyRequestContributors`, and
   a contributor's own work through `strategyContributions` and
   `strategyContributionSnapshot` (`contributor.ts`). The unpaginated list measured here
   is therefore an upper-bound shape, not what P4 returns.

## 4. Area 2 — Concurrent contributors and handle allocation

Raw: `concurrency.json` (1, 5, 20 contributors, pooled), `concurrency-high.json`
(50 pooled; 20 and 50 direct), `concurrency-cases.json`. Each trial uses a fresh request
owned by a fresh synthetic owner, and contributor accounts rotate so every account stays
inside its 20-proposals-a-day budget. Successes are separated from expected refusals.

| Contributors | Mode   | Trials | Successes | Expected refusals   | Unexpected failures | e2e p50 / p95 (ms) | Server p50 / p95 (ms) | Successes/s |
| ------------ | ------ | ------ | --------- | ------------------- | ------------------- | ------------------ | --------------------- | ----------- |
| 1            | pooled | 40     | 40        | —                   | 0                   | 602 / 628          | 1.5 / 2.0             | 1.65        |
| 5            | pooled | 25     | 125       | —                   | 0                   | 779 / 1,002        | 190 / 365             | 5.0         |
| 20           | pooled | 15     | 300       | —                   | 0                   | 1,507 / 2,446      | 895 / 1,826           | 8.0         |
| 50           | pooled | 10     | 400       | 100 `limit-reached` | 0                   | 2,708 / 4,623      | 1,979 / 3,879         | 8.2         |
| 20           | direct | 5      | 100       | —                   | 0                   | 1,621 / 2,558      | 924 / 1,861           | 7.7         |
| 50           | direct | 5      | 8         | —                   | 242 (see below)     | —                  | —                     | —           |

- **Handle allocation is stable.** In every pooled and 20-direct trial the handles were
  dense (1..n, no gaps) and `next_handle` was correct (95/95 pooled and direct-20 trials).
  A failed submission rolls back its handle: refused attempts never leave holes. At 50
  contributors exactly 40 succeed per request (the 40-active-proposal cap) and 10 get
  `limit-reached`.
- **The hot request row serializes submissions.** Throughput saturates at ≈ 8
  successful submissions per second per request regardless of the contributor count,
  and the sampler (`pg_stat_activity` every 5 ms, server side) saw up to **n−1 backends
  waiting on the request-row lock** (4, 19 and 49 at 5, 20 and 50 contributors) and no
  advisory-lock waiters. Server time rises with queue position because the statement
  waits for the lock: at 20 contributors p50 server time is 895 ms for a statement that
  takes 1.4 ms alone. This is the same mechanism measured in area 6 (section 6).
- **The serialized slot is ≈ 120 ms, which is about one network round trip.** The
  submit statement itself is 1.4 ms, but the lock is held until the transaction
  commits, and `withCollectionSession` spends several round trips of ≈ 100 ms each
  around it. _Inference, not measured in-region:_ from a function in the same region the
  slot should shrink by one to two orders of magnitude, and so should the queue.
  Re-measure in-region (section 12).
- **Contention cases** (`concurrency-cases.json`, 10 trials each):
  - One contributor submitting five times at once to one request: 3 succeed, 2
    `limit-reached` (the 3-per-contributor cap), handles dense, 10/10 trials.
  - Snapshot refreshed during a 20-way burst: in these trials the refresh committed
    first, so all 20 got `not-accepting` (stale version), handles dense and
    `next_handle` correct, 10/10. A refresh that lands mid-burst was not captured
    separately; the outcome depends on arrival order.
  - Owner edit during a 20-way burst: p50 e2e 1,185 ms loaded vs 606 ms idle (server
    581 ms vs 1.7 ms), i.e. the owner queues behind the contributors for the same row.
  - Refusal paths: proposal quota (21st in a day) refused in 598 ms, the 6th open
    request refused in 610 ms. The 11th request command in a day was refused as
    `limit-reached` (the 5-open-requests cap fires first in that sequence), so the
    10-per-day request quota refusal was **not** exercised on its own here.
- **Capacity limit of this compute: out of memory.** With **50 simultaneous direct
  connections** nearly every statement failed (`out of memory`: 216, `Couldn't connect
to compute node`: 16, `could not load library plpgsql.so`: 6, regex out of memory: 4;
  8 successes of 250). The same compute handled 20 direct and 50 pooled connections.
  During earlier attempts, crashed runs left 35–50 idle backends open in their own
  database, and out-of-memory errors then also appeared on the pooled 50-way run (23
  errors in one trial); after those backends were terminated and the runs repeated, the
  pooled 50-way run had zero unexpected failures. So the pooled result is clean, the
  direct-50 result is real, and the earlier pooled errors are attributed to the leaked
  connections, not to the primitive. That attribution is an inference from the timeline.

## 5. Area 3 — Resolver latency

Raw: `resolver.json` (Lab). Database level only (no HTTP; deferred to M3). Eight
paths, interleaved in shuffled order, 200 samples each after warm-up, pooled and direct,
plus a cold-connection pass against a warm compute. Fixtures: `valid` (20 KB snapshot),
`valid-empty-snapshot` (353 B body), `replaced`, `deleted` (account purge), `closed`,
`expired` (aged with the restore fixture), `unknown`, `malformed`.

| Path (pooled)        | Returns          | Body (B) | e2e p50 / p95 / p99 (ms) | Server p50 / p95 / p99 (ms) |
| -------------------- | ---------------- | -------- | ------------------------ | --------------------------- |
| valid                | open             | 20,282   | 386.7 / 406.7 / 422.5    | 0.581 / 0.670 / 0.730       |
| valid-empty-snapshot | open             | 353      | 380.8 / 405.8 / 415.4    | 0.453 / 0.543 / 1.107       |
| replaced             | null             | 4        | 383.2 / 405.2 / 422.6    | 0.407 / 0.478 / 0.521       |
| deleted              | null             | 4        | 384.2 / 405.4 / 435.4    | 0.404 / 0.476 / 0.615       |
| closed               | `{title,status}` | 56       | 381.8 / 408.2 / 445.1    | 0.439 / 0.530 / 1.794       |
| expired              | `{title,status}` | 57       | 382.2 / 406.9 / 417.0    | 0.449 / 0.524 / 0.568       |
| unknown              | null             | 4        | 380.2 / 406.9 / 453.1    | 0.407 / 0.484 / 0.544       |
| malformed            | null             | 4        | 381.4 / 407.2 / 421.8    | 0.242 / 0.306 / 0.364       |

Direct mode gives the same picture (server p50 0.39–0.43 ms for the null paths, 0.73 ms
for the valid 20 KB path). Cold connection against a warm compute: 726 ms p50 (valid),
649 ms (unknown), 671 ms (closed) — connection setup plus one resolve.

Comparison against `valid-empty-snapshot` (Mann-Whitney U and bootstrap 95% CI of the
median difference, pooled):

- **End to end**, the null paths and closed/expired differ from it by −0.6 to +3.4 ms
  with CIs that include zero (p 0.44–0.83). Only `valid` differs (+5.9 ms, CI 1.4–8.6,
  p 0.03), and it returns a 20 KB body.
- **Server side**, the paths are separable with high power because the noise is a few
  microseconds: `replaced`, `deleted` and `unknown` are ≈ 0.04–0.05 ms faster than
  `valid-empty-snapshot` (p < 0.001), `malformed` ≈ 0.2 ms faster, `closed` and
  `expired` indistinguishable (p 0.08 for expired), and `valid` ≈ 0.13 ms slower.

**What this supports.** End to end from a client with ≈ 100 ms of jitter, the
unavailable paths (replaced, deleted, unknown, malformed) were not distinguishable from
an open request with an empty snapshot at N=200; that is a statistically inconclusive
result and is **not** evidence that they are indistinguishable. At the database level
there are measurable tens-of-microseconds differences between found and not-found
paths, and a 20 KB body is visibly different. Whether this matters depends on the HTTP
layer (caching, uniform response shaping, padding), which M3 must measure.

## 6. Area 6 — Lock contention, slow statements and plans (coverage)

Area 6 is covered by evidence collected in areas 2, 4, 5 and 7 rather than by a
separate run:

| Question                        | Evidence                                                                                                                                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request-row lock wait and queue | Area 2: up to n−1 row-lock waiters, no advisory waiters; server time = queue position × ≈ 120 ms; owner edit p50 581 ms server under a 20-way burst vs 1.7 ms idle                                                        |
| Lock hold                       | ≈ 120 ms per serialized submission from this client, dominated by session round trips (inference, section 4)                                                                                                              |
| Statements over 100 ms          | `latency.json`: none. Area 2: only the contended `strategy_submit_proposal` (mean 0.87–1.77 s, all lock wait) and the 5 ms sampler itself. Area 4: one seeding insert (max 106 ms). Area 5: seeding batches and `analyze` |
| Account purge vs other accounts | Area 7: no lock waiters sampled (2,837 samples), 0 creates failed and resolves were not slowed (p50 415 ms vs 430 ms idle) while a 30-request, 1,200-proposal purge ran                                                   |
| Representative plans            | `storage.json`, `plansAtLargestStage` (10,247 requests, 50,083 proposals): 11 plans, listed below                                                                                                                         |

Plans at 10,000 requests (all index-driven, no sequential scans of the strategy
tables): resolve by digest `Index Scan strategy_requests_token_digest_key` (0.024 ms);
owner request list (RLS) 0.41 ms; requester proposal list (RLS) 1.3 ms (4 buffer
reads); author's own proposals `strategy_proposals_contributor_order` 0.4 ms; moderated
proposals (definer function) 1.1 ms; submit active-proposal count bitmap scan 0.04 ms;
owner request count 0.05 ms; receipt count index-only 0.04 ms; expiry prune 0.02 ms;
purge shape 0.03 ms. Operation latency did not degrade with volume: resolve server p50
0.516 / 0.535 / 0.530 ms and create server p50 2.27 / 2.39 / 2.47 ms at 0 / 1,000 /
10,000 requests.

## 7. Area 4 and area 5 — Receipts, quotas and storage growth

### Receipts and quota overhead (area 4, Lab, `receipts.json`)

| Command | First execution, server p50 (ms) | Replay, server p50 (ms) | Same result on replay |
| ------- | -------------------------------- | ----------------------- | --------------------- |
| create  | 2.25                             | 0.75                    | yes                   |
| edit    | 1.84                             | 0.49                    | yes                   |
| refresh | 2.55                             | 0.75                    | yes                   |
| replace | 1.90                             | 0.49                    | yes                   |

A replay answers from the receipt before the revision check and is 3–4× cheaper. A
replay writes nothing (receipt table size unchanged).

- **Live receipt inventory does not matter.** Edit server p50 was 1.90 / 1.91 / 1.95 /
  2.03 ms with 0 / 64 / 128 / 240 live receipts seeded for the account (the cap is 256).
- **Isolated statement costs** (server side, 300 iterations, rolled back, 240 live
  receipts): receipt lookup miss 0.49 ms, count 0.075 ms, receipt insert 0.16 ms,
  counter upsert 0.16 ms, quota upsert 0.14 / 0.18 ms, expiry delete with no rows
  0.03 ms. Receipt and quota bookkeeping is below 1 ms per command in total.
- **Pruning**: the first command after N expired receipts (server p50 for an edit) took
  2.36 / 2.59 / 2.84 ms at N = 0 / 100 / 250, so pruning costs ≈ 2 µs per expired
  receipt and is paid by that command (see `firstCommandByExpiredReceipts`).
- **Isolation limitations.** The receipt table in this run held rows seeded for the
  inventory cases, so the "growth per 1,000 commands" series
  (`receiptInventoryGrowth`) is contaminated by pruning and is **not** used; per-receipt
  size comes from area 5. Seeded receipts were inserted by the owner role.

### Storage growth (area 5, Lab, `storage.json`)

Direct SQL seeding (20 requests per owner, 3 contributors and 5 proposals per request,
1 receipt per request), measured with `pg_total_relation_size` at 0, 1,000 and 10,000
requests. Seeding time is reported separately from runtime latency.

| Relation                        | 10,247 requests / 50,083 proposals                  | Per row (approx.)                           |
| ------------------------------- | --------------------------------------------------- | ------------------------------------------- |
| `strategy_requests`             | 64.6 MB (heap 7.3, TOAST 55.4, indexes 1.8)         | 6.3 KB                                      |
| `strategy_proposals`            | 63.4 MB (heap 57.2, indexes 6.1)                    | 1.27 KB                                     |
| `strategy_request_contributors` | 6.5 MB                                              | 0.22 KB                                     |
| `strategy_commands` (receipts)  | 4.3 MB                                              | 0.42 KB                                     |
| Whole database                  | **10 → 25 → 152 MB** at 0 / 1,000 / 10,000 requests | ≈ 15 KB per request including its proposals |

Compressed storage per row (TOAST): typical snapshot 20,014 B → 4,610 B stored, a
proposal 5,163 B → 1,014 B; large 159,995 B → 34,427 B and 31,866 B → 1,569 B; ceiling
snapshot 335,081 B → 11,451 B (highly repetitive synthetic text). Expect real text to
compress less (section 1).

## 8. Area 7 — Account deletion and recovery, maximum retained account

Raw: `recovery.json` (Lab). One owner with 30 requests and 1,200 proposals (40 per
request, 20 contributors), the maximum retained account, with typical and large
envelopes, **three repetitions each**, every repetition on its own database that is
dropped afterwards. Workflow reused: `issueSharingCut`, template copy, backup, ledger
export, `verifySharingCheckpoint`, `restoreSharingDatabase`, `rotateStrategyAfterRestore`,
`purgeAccount` with the production custody format.

| Step (ms, 3 reps)                  | Typical envelope                               | Large envelope                                 |
| ---------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| Database size at seed              | 11 MB                                          | 12 MB (compressed)                             |
| Issue cut                          | 1,018 / 1,075 / 1,221                          | 1,042 / 999 / 1,009                            |
| Template copy                      | 842 / 896 / 918                                | 827 / 808 / 874                                |
| Backup (artifact 9.9 MB / 52.6 MB) | 3,732 / 3,980 / 3,457                          | 6,011 / 6,377 / 6,463                          |
| Ledger export                      | 3,160 / 3,349 / 3,153                          | 6,546 / 7,531 / 6,092                          |
| Verify checkpoint                  | 133 / 202 / 167                                | 521 / 1,053 / 643                              |
| Restore latest cut                 | 19,504 / 10,178 / 11,061                       | 15,517 / 18,343 / 16,544                       |
| Restore older cut                  | 10,175 / 10,145 / 10,718                       | 21,667 / 17,768 / 15,029                       |
| Rotate after restore               | 3,606 / 3,593 / 3,858                          | 4,015 / 3,782 / 3,436                          |
| Purge, first / repeat              | 10.9 s / 4.9 s; 10.7 s / 4.9 s; 11.6 s / 4.3 s | 10.1 s / 4.1 s; 10.9 s / 4.3 s; 11.6 s / 4.3 s |
| Client RSS peak during the run     | 226–315 MB                                     | 743–870 MB                                     |

- Every restore returned 30 requests and 1,200 proposals; every purge ended with 0
  requests, 0 orphans and 0 receipts, and the repeated purge was idempotent. The
  ledger verification and the rotation succeeded in all six repetitions (the recovery
  correctness findings are not reopened).
- **Purge does not block other accounts**: while it ran, 0 concurrent creates failed,
  no lock waiters were sampled and the concurrent resolve p50 was 390–415 ms against
  390–430 ms idle.
- The first restore of a repetition is sometimes slower (typical rep 1: 19.5 s vs 10.2 s),
  consistent with a cold database; the large envelope dominates backup size and client
  memory (870 MB), which matters if this tool is ever run on a constrained machine.
- All of this is wall time from the Windows client including network; the user-visible
  rehearsal (M5) is separate.

## 9. Cold start (area 3, cold compute) — not measurable, documented and skipped

The protocol asks for compute cold-start after more than 5 minutes idle. Neither
compute can suspend: both report `suspend_timeout_seconds: 0` (the free-plan default
used by these projects), and the Lab compute's `started_at` did not change in the 2 h
that followed (18:33 UTC at creation, still active). Changing the suspend timeout is an
infrastructure change this run was told not to make (and the original project refuses
it on this account). `scripts/measurements/s1b/area3b-coldstart.ts` is committed and
ready, but no cold-start figure is reported. What is reported instead is the
**cold-connection** cost (section 5): ≈ 650–730 ms against a warm compute.

## 10. Findings, recommended limit decisions and proposals

### Recommended limit decisions (no change proposed)

The measurements do not argue for changing any limit; they argue for measuring the
HTTP layer before touching any of them.

| Limit                                                         | Evidence                                                                                                                         | Recommendation                                                                                                |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 40 active proposals / request, 3 / contributor                | Both enforced under contention; handles stay dense; the worst-case queue is 40 serialized submissions                            | keep                                                                                                          |
| 256-receipt cap, receipt TTL                                  | Receipt bookkeeping < 1 ms per command, no effect from inventory size                                                            | keep                                                                                                          |
| 10 request commands / 20 proposals per day, 5 open            | Enforced and refused cheaply (≈ 600 ms end to end); the 10-per-day refusal was not isolated                                      | keep; re-test the 10-per-day refusal in P3                                                                    |
| 98,304 B proposal and 512,000 B snapshot (application limits) | Ceiling-size operations: 7–9 ms server for create/refresh, 3.5 ms submit; proposal list of ceiling payloads is a 3.5 MB response | keep; the 512,000 B snapshot limit was not reached by any tier; DB backstops (524,288 B, 131,072 B) untouched |
| 30 retained requests / 1,200 proposals                        | Full purge/backup/restore cycle completes in ≈ 10–20 s per step                                                                  | keep                                                                                                          |

### Observed bottlenecks

1. Per-request serialization: ≈ 8 submissions per second per hot request from this
   client, queue position visible in server time and in the owner's edit latency.
2. Session round trips: ≈ 490 ms of empty-session overhead from this client; with the
   lock held across them, they set the serialized slot.
3. Memory of a 0.25 CU compute: 50 simultaneous direct connections exhaust it.
4. Response size of the proposal list at large payloads.

### Proposed improvements (not implemented in this PR)

1. **Shorten the request-row lock hold.** Take the row lock as late as possible and
   reduce statements between lock and commit (for example a single call that does
   capability, fences and the primitive), so the lock no longer spans several round
   trips. Expected effect depends on the in-region RTT; measure first.
2. **Keep the proposal list paginated and bounded.** The primitive is fast and the 3.5 MB
   ceiling response is not; P4 already pages at 40, and whether that page size is
   right must be measured on the P4 contracts, not on this approximation.
3. **Bound the pooled connection count** per deployment relative to compute size, and
   alert on `out of memory`/`Couldn't connect to compute node` as capacity signals.
4. **Make tools that leak connections on crash safe** (the S1b harness now terminates
   its own backends on cleanup); production code was not observed to leak.
5. **Stream backup artifacts** if the recovery tool ever runs on small machines (870 MB
   client RSS for the large retained account).

## 11. Resource consumption

| Resource                                | Observation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Original branch (areas 1–2) at deletion | 2,020 compute-s, 8,072 active-s, 2.44 GB transferred, 118 MB logical                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Original project before/after (project) | 29,416 compute-s total at the last reading; the project hit 95% storage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Lab project at the end of the run       | 1,283 compute-s, 5,120 active-s, 76 MB transferred, 61 MB logical branch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Lab peak database during the run        | 152 MB (area 5 at 10,000 requests) on top of 61 MB; below the 75% preventive threshold of the 1 GiB limit at every check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Client                                  | RSS 92 MB idle to 870 MB (area 7 large); CPU ≈ 4–5 s user+system per repetition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Quotas                                  | The free plan exposes neither the total storage quota nor its consumption through the API (`synthetic_storage_size` is 0, the consumption endpoint returns 403). The 1 GiB per-branch limit and the 75% preventive threshold were checked against branch logical size, which is only a proxy: **monitoring branch logical size does not guarantee that project storage quota remains.** Project storage also counts the 6 h history window (not measurable here), other branches, including other sessions' branches, and shared data. The original project reached 95% of its quota while its largest branch was 118 MB logical, which is exactly that gap. |

### Cleanup (verified)

- Original project: the `s1b-measure-disposable` branch was deleted after its evidence
  was committed (identity checked: name, id, not default, no children); every `s1b_*`
  database was dropped and leaked backends were terminated beforehand. Remaining
  branches: `production`, `development`.
- Lab project: the `s1b-measure-disposable` branch and every `s1b_*` database were
  deleted. `main` remains, plus a branch of another session (`p5-requester-rehearsal`,
  created at 20:00 UTC while S1b ran on its own branch and compute). It was not touched;
  it has its own compute, so it did not share CPU or memory with the measured compute,
  but the free-plan storage quota is shared at project level.
- Local credentials files and the temporary custody directories were deleted.
- The Lab project itself was kept: it was created by the project owner for this work and
  is the natural place for the later HTTP stage.

## 12. Remaining measurements (need P3/P4 or a person)

- **M3, HTTP layer on P3**: resolver latency and cold-start of the HTTP path, uniform
  response shape, rate limiting, request-size handling, in-region measurement from a
  deployed function (this also fixes the network caveat of section 1).
- **M4, product-path measurements on the P3/P4 contracts**: the requester read models
  `strategyRequestProposals` and `strategyRequestContributors` (page size 40,
  `all`/`new`/`hidden` filters), the contributor read models
  `strategyContributions` and `strategyContributionSnapshot`, the moderation and
  contributor commands behind `/api/strategy-requests/[id]/proposals`,
  `/contributors`, `/moderation` and `/contributions`, and the link-share flows. The
  submission path to measure is the P4 contributor command, not the P2 primitive
  measured here.
- **M5, user rehearsal**: deletion and recovery as experienced by a person with the
  custody workflow.
- **Cold start**: needs a compute that can suspend (a different plan or an explicit
  infrastructure decision).
- **Direct-50 and pooled-50 on a larger compute**, and the isolated 10-per-day quota
  refusal.

## 13. Reproduction

### Historical checkout (required)

S1b measured the P2 baseline. The current `main` has later migrations, so the harness
refuses to run there; reproduce from the dedicated tag, which holds the P2 code and
schema (`ae4b76f`, last migration `0013`) plus the S1b scripts and the hardened guard:

```bash
git fetch origin tag s1b-p2-baseline
git worktree add ../EdenForge-s1b-p2 s1b-p2-baseline
cd ../EdenForge-s1b-p2
pnpm install --frozen-lockfile
pnpm typecheck && node --test tests/s1b-measurement-guard.test.ts   # no database, no Neon
```

Baseline compatibility is verified before any connection: the harness reads
`drizzle/meta/_journal.json` and the SHA-256 of `0013` and stops with the tag name if
either differs (this is what happens on `main`).

### Target (a disposable Lab only)

The harness refuses the original EdenForge project (`icy-silence-96249265`) and its known
persistent endpoints (Production, Development and the retired S1b compute), and it
verifies the target through the server itself before it provisions, terminates backends
or drops anything. It cannot reproduce areas 1–2 on the original compute, which is
excluded on purpose; all areas are re-run on a Lab. Prepare a separate free Neon project:

1. a branch with a database `edenforge_test` and the unprivileged `edenforge_runtime`
   role (`create role edenforge_runtime login noinherit`, then set its password);
2. mark the root database as the disposable Lab:
   `comment on database edenforge_test is 's1b-disposable-lab:<project-id>';`
3. set `EDENFORGE_S1B_LAB_PROJECT_ID=<project-id>`, `EDENFORGE_S1B_COMPUTE=<endpoint-id>`,
   `EDENFORGE_TEST_MIGRATION_DATABASE_URL` (owner, direct host) and
   `EDENFORGE_TEST_DATABASE_URL` (`edenforge_runtime`, pooled host) in
   `.env.s1b.local`. Never commit these values.

The server must report the same project and endpoint (`neon.project_id`,
`neon.endpoint_id`) and the marker; the harness only creates, terminates and drops
databases named `s1b_<label>_<hex>` that carry its ownership comment.

| Area                      | Command                                                                             | Result file(s)                                                        |
| ------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1 latency (+ `--control`) | `pnpm measure:s1b:latency`                                                          | `latency.json`, `latency-control-lab.json`                            |
| 2, 6 concurrency          | `pnpm measure:s1b:concurrency` (`--levels`, `--direct`, `--cases-only`, `--suffix`) | `concurrency.json`, `concurrency-high.json`, `concurrency-cases.json` |
| 3 resolver                | `pnpm measure:s1b:resolver`                                                         | `resolver.json`                                                       |
| 3b cold start             | `pnpm measure:s1b:coldstart`                                                        | not run (section 9)                                                   |
| 4 receipts                | `pnpm measure:s1b:receipts`                                                         | `receipts.json`                                                       |
| 5 storage                 | `pnpm measure:s1b:storage`                                                          | `storage.json`                                                        |
| 7 recovery                | `pnpm measure:s1b:recovery`                                                         | `recovery.json`                                                       |

Every script accepts `--smoke`. Results are written to
`docs/measurements/strategy-requests-s1b/`; `environment-comparison.json` compares the two
computes. Smoke results (`*.smoke.json`) are not evidence. The raw results committed here
are the original, unaltered outputs of the accepted run.
