# Strategy Requests — S1a domain measurements

Status: evidence. This note measures the merged P1 domain contracts (`cc5913c`)
against synthetic Another Eden player scenarios and reports what the numbers support.
**No limit is changed in this increment**, and no P1, P2 or recovery implementation
file is touched; the coordinated changes are owned by Codex.

**Closure (after review of `8c81404`).** The measurements were accepted as evidence
and Finding A was decided: the application proposal-envelope ceiling rises from
49,152 to 98,304 bytes with every product-visible field limit preserved. That
decision, its verification against CJK, emoji, mixed-language text, JSON escaping and
control characters, the compact-JSON versus `jsonb` distinction and the recommended
131,072-byte storage ceiling are recorded in **§21 of
`docs/strategy-requests-technical-plan.md`** and in §8 below. The results in §2 and §3
are the original run at `8c81404` and are preserved unchanged as historical evidence.

Scope: the database-independent half of S1 (§14, §15 of
`docs/strategy-requests-technical-plan.md`). Database latency, contention, quota and
storage-growth measurements are deferred to S1b (§6 below) and are not estimated here.

No Production, Neon or real player data was used. Every input is synthetic and
deterministic; the only external input is the committed demo catalog
(`public/data/characters.v1.json`, 332 forms, 217 identities).

## 1. What was run

| Artifact                                                            | Purpose                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `tests/fixtures/strategy-requests-s1a.ts`                           | Synthetic catalogs, player collections, contributions, text styles              |
| `scripts/measurements/strategy-requests-payloads.ts`                | Sizes, encoding, headroom, boundary behaviour (`pnpm measure:payloads`)         |
| `scripts/measurements/strategy-requests-benchmarks.ts`              | Pure-function CPU cost with warm-up and percentiles (`pnpm measure:benchmarks`) |
| `scripts/measurements/strategy-requests-ceiling.ts`                 | Verification of the accepted ceiling, §8 (`pnpm measure:ceiling`)               |
| `scripts/measurements/lib.ts`                                       | Size, compression and benchmark helpers                                         |
| `docs/measurements/strategy-requests-s1a/payloads.json`             | Raw payload results (original run, preserved)                                   |
| `docs/measurements/strategy-requests-s1a/benchmarks.json`           | Raw benchmark results (original run, preserved)                                 |
| `docs/measurements/strategy-requests-s1a/ceiling-verification.json` | Raw ceiling-verification results                                                |
| `tests/strategy-requests-s1a.test.ts`                               | Keeps the fixtures deterministic and the measured sizes pinned                  |

Player scenarios: new player (28 owned), mid-game player seeking boss assistance
(137), experienced player (270), completionist (332), completionist on a 2x catalog
(664), on a 5x catalog (1660), and a synthetic collection sitting exactly on the
2500-form snapshot ceiling. Each is projected under **all eight** combinations of
Stellar Awakening, rarity and Light/Shadow disclosure.

Contributions: quick team recommendation (no phases, Main Sidekick only); a typical
contribution (Main and Sub Sidekicks, two phases, one YouTube reference); a detailed
six-phase strategy (32 steps, several actors per step, an Another Force instruction,
three videos); the same written multilingually; and the maximum shape (6 phases, 40
steps, every optional field present, every length limit saturated) in six text styles.

Environment: Node v24.22.1, Windows 11 (10.0.26300), 12th Gen Intel Core i7-12700H,
20 logical cores. **Local CPU timings of pure functions, not Production latency.**

## 2. Payload sizes

Raw UTF-8 bytes are what `checkPayload` and the database ceilings count. Compressed
figures are transport only and appear separately; they are never a storage figure.

### Snapshots (full disclosure)

| Scenario                  | Forms | Bytes   | gzip   | Bytes/form | % of 512,000 |
| ------------------------- | ----- | ------- | ------ | ---------- | ------------ |
| New player                | 28    | 1,909   | 314    | 68.2       | 0.37         |
| Mid-game                  | 137   | 8,660   | 1,098  | 63.2       | 1.69         |
| Experienced               | 270   | 16,722  | 1,994  | 61.9       | 3.27         |
| Completionist (332)       | 332   | 20,404  | 2,292  | 61.5       | 3.99         |
| Completionist, 2x catalog | 664   | 41,731  | 3,965  | 62.9       | 8.15         |
| Completionist, 5x catalog | 1,660 | 105,639 | 8,975  | 63.6       | 20.63        |
| At the 2500-form ceiling  | 2,500 | 159,620 | 13,240 | 63.9       | 31.18        |

A real snapshot costs **61–68 bytes per form**, dominated by the form id.

### Proposal envelopes

| Contribution                       | Phases | Steps | Code units | Bytes  | gzip | % of 49,152 | Valid  |
| ---------------------------------- | ------ | ----- | ---------- | ------ | ---- | ----------- | ------ |
| Quick team recommendation          | 0      | 0     | 581        | 581    | 307  | 1.2         | yes    |
| Typical contribution               | 2      | 11    | 5,163      | 5,163  | 532  | 10.5        | yes    |
| Detailed multi-phase strategy      | 6      | 32    | 10,635     | 10,635 | 765  | 21.6        | yes    |
| The same, multilingual             | 6      | 32    | 11,083     | 14,878 | 750  | 30.3        | yes    |
| Every field at its limit, Latin    | 6      | 40    | 31,866     | 31,866 | 848  | 64.8        | yes    |
| Every field at its limit, Spanish  | 6      | 40    | 31,866     | 34,277 | 595  | 69.7        | yes    |
| Every field at its limit, mixed    | 6      | 40    | 31,866     | 43,775 | 715  | 89.1        | yes    |
| Every field at its limit, emoji    | 6      | 40    | 31,866     | 60,266 | 627  | **122.6**   | **no** |
| Every field at its limit, Japanese | 6      | 40    | 31,866     | 88,666 | 842  | **180.4**   | **no** |

### UTF-8 bytes versus character count

Zod `.max()` counts **UTF-16 code units**, the database counts **UTF-8 bytes**. For a
400-code-unit step text: Latin 400 bytes (1.00/unit), Spanish 434 (1.09), a realistic
multilingual mix 570 (1.43), astral emoji 800 (2.00), Japanese 1,200 (**3.00**). Three
bytes per code unit is the worst case a length limit allows.

### Compression

Compression ratios from repetitive synthetic filler are far too optimistic. The same
maximum envelope compresses 31,866 → 848 bytes (37x) with repeated filler but
31,866 → 6,953 bytes (**4.6x**) when the step texts are non-repeating prose. Snapshots,
which are genuinely repetitive, compress about 9x. **Never size a storage ceiling
against a compressed figure**; the P1 checks and the planned column checks are raw bytes.

### Disclosure does not reduce size

Withholding disclosure makes snapshots slightly **larger**, not smaller: an undisclosed
field is stored as explicit `null` (four characters), while `true`, `5` and `255` are
shorter. Completionist snapshot: 20,404 bytes at full disclosure, 21,870 bytes with
nothing disclosed (**+7.2 %**). Disclosure is purely a privacy control; the planning
worst case for size is _minimum_ disclosure, not maximum.

## 3. Computational performance

p50 / p95 / p99 per operation, warm JIT, 30–40 timed samples after 8–10 warm-up
batches. The figures below are the committed run in
`docs/measurements/strategy-requests-s1a/benchmarks.json`; repeated runs of the same
case on the same machine moved p50 by up to 30 %, so read them as orders of magnitude.

| Function                         | Case                       | p50      | p95      | p99      |
| -------------------------------- | -------------------------- | -------- | -------- | -------- |
| `projectStrategySnapshot`        | 332 owned                  | 1.48 ms  | 3.06 ms  | 5.86 ms  |
| `projectStrategySnapshot`        | 1,660 owned                | 8.06 ms  | 13.51 ms | 17.19 ms |
| `projectStrategySnapshot`        | 2,500 owned (ceiling)      | 12.15 ms | 19.74 ms | 20.71 ms |
| `snapshotSchema.parse`           | 332 forms                  | 0.78 ms  | 1.21 ms  | 3.29 ms  |
| `snapshotSchema.parse`           | 2,500 forms                | 6.89 ms  | 11.74 ms | 15.58 ms |
| `checkPayload` byte check alone  | 2,500 forms                | 1.14 ms  | 1.58 ms  | 1.65 ms  |
| `snapshotCollectionAvailability` | 332 forms                  | 0.98 ms  | 3.49 ms  | 7.21 ms  |
| `snapshotCollectionAvailability` | 2,500 forms                | 6.88 ms  | 9.80 ms  | 14.95 ms |
| `formAvailability`               | last form of 2,500         | 7.93 µs  | 10.30 µs | 12.57 µs |
| `formAvailability`               | absent form of 2,500       | 8.06 µs  | 10.65 µs | 11.66 µs |
| `formAvailability` x6 (one team) | 2,500-form snapshot        | 19.69 µs | 35.31 µs | 41.50 µs |
| `proposalEnvelopeSchema.parse`   | detailed (6 phases)        | 0.75 ms  | 1.30 ms  | 1.68 ms  |
| `proposalEnvelopeSchema.parse`   | maximum shape (Latin)      | 2.07 ms  | 2.81 ms  | 2.88 ms  |
| `readProposalEnvelope`           | unsupported future version | 0.060 µs | 0.070 µs | 0.210 µs |
| `normalizeProposalDraft`         | 6 phases, 32 steps         | 5.01 µs  | 7.18 µs  | 8.28 µs  |
| `parseYouTubeReference`          | accepted watch URL         | 5.07 µs  | 7.49 µs  | 7.79 µs  |
| `parseYouTubeReference`          | rejected embed HTML        | 0.08 µs  | 0.11 µs  | 0.15 µs  |

Per form: projection costs 3.2–4.9 µs, validation 1.7–2.8 µs, roughly linear.

Observations:

- **Snapshot work is the only expensive thing in the domain layer.** At today's
  catalog a completionist costs about 1.5 ms; at the 2500-form ceiling, 12 ms p50 and
  21 ms p99 on one core. It runs on create and refresh, not on every read.
- **The aggregate byte check is about a sixth of snapshot validation** (1.14 ms of
  6.89 ms at 2,500 forms) and, per §4 below, can never reject anything.
- **`formAvailability` is a linear scan** (`snapshot.forms.find`). Six slots cost
  20 µs and are fine. A view that calls it once per catalog row would be quadratic:
  2,500 rows x ~8 µs ≈ **20 ms per render**. The consuming increment (P5/P7) should
  build one `Map` from `snapshot.forms` and look up by id.
- **Forward compatibility is free.** A future envelope version is rejected in about
  60 ns without running the schema.
- Everything else (parsing, draft normalization, proposal validation) is microseconds
  and needs no attention.

## 4. Limits assessment

All nineteen per-field boundaries behave exactly: the value at the limit is accepted
and the value one over it is rejected. The aggregate envelope boundary was tested at
the exact byte: 49,152 bytes accepted, 49,153 rejected.

### Finding A — field maxima can exceed the aggregate envelope limit (defect, now decided)

**Decided:** option 1 below was accepted. The application ceiling rises to 98,304
bytes with every field limit preserved; see §8 for the verification and the storage
ceiling, and §21 of the technical plan for the decision record.

A contributor can fill every field to the limit the UI shows and still be rejected
with `payload-too-large`, with no field over its own limit. The per-field limits allow
**28,400 code units** of text in one envelope; at three bytes per code unit that is
85,200 bytes of text against a 49,152-byte ceiling. Measured on the real schema: the
maximum shape is 31,866 bytes in Latin (65 % of the limit) and **88,666 bytes in
Japanese (180 %)**; emoji reaches 123 %. Japanese and emoji are ordinary for this
game's audience, so this is reachable in normal use, not an abuse case.

Two coherent resolutions, both the owner's call:

1. **Raise `proposalBytes` to 98,304 bytes (96 KiB).** Covers the measured worst case
   (88,666) with headroom. Keeps every product-visible field limit as approved.
   Storage impact is bounded: realistic contributions measure 0.6–15 KB, so the
   ceiling only stops abuse, it does not describe typical rows.
2. **Keep 48 KiB and cut the text budget to about 16,000 code units**, roughly halving
   step text or the step count, so that 3 bytes/unit still fits.

Recommendation: option 1, decided **before `0013`**, because a database column check
is expensive to change afterwards. Independently of the choice, the editor must show
a **byte** budget, not only character counters, and `payload-too-large` must be a
reachable, explained state in the UI.

### Finding B — three ceilings are unreachable and can never reject anything

| Ceiling                              | Largest value the schema can accept | Reachable |
| ------------------------------------ | ----------------------------------- | --------- |
| `snapshotBytes` 512,000              | 335,081 (2,500 forms, 80-char ids)  | no (65 %) |
| `maxPublicTeamBytes` 81,920          | 34,857 (all fields, Japanese)       | no (43 %) |
| Request input check (reuses 512,000) | 11,349 (all fields, Japanese)       | no (2 %)  |

These are harmless as defence in depth, but they are not the limits that bind, and
`snapshotBytes` costs a full `JSON.stringify` on every validation. Recommended:
keep the values (no evidence to change them), and record in the plan that
`snapshotForms` is the operative snapshot limit. `requestInputSchema` reusing
`limits.snapshotBytes` is a readability problem rather than a behavioural one; a
dedicated, clearly non-binding `requestBytes` constant would say what is meant.

### Finding C — 2,500 is three separate ceilings that must move together

`limits.snapshotForms`, `catalogSchema.forms.max` and the 2,500-entry cap in
`progressSchema` are independent constants with the same value. Today's catalog is
332 forms, so they start to bind at **7.5x the current catalog**. A 2x catalog
(41,731 bytes) and a 5x catalog (105,639 bytes) are comfortably inside every ceiling.
No change is justified now; raising one later means raising all three, and at the
observed 64 bytes per form a 5,000-form snapshot would be ≈320 KB — still inside
512,000 with realistic ids, but ≈670 KB with 80-character ids.

### Finding D — the shape limits are not the constraint; encoding is

The richest realistic strategy measured (6 phases, 32 steps, 3 videos) is 10,635
bytes, 22 % of the envelope limit. At the full 6 phases / 40 steps with maximum text
it is still only 65 % in Latin. **Phases (6), steps per phase (20), steps total (40)
and videos (3) have no measured reason to change.** What moves the envelope over the
line is text length multiplied by bytes per character, which is Finding A.

### Finding E — length limits are in code units, which is a product question

The same `max(400)` buys 400 Latin characters, 400 Japanese characters or 200 emoji
(each astral emoji costs two code units). This is a fairness and copy question for the
owner, not a technical defect. Recommended: state the unit in the UI, and do not change
the numbers on this evidence.

### What synthetic benchmarks cannot establish

The open quota and policy numbers — 5 open and 30 retained requests per owner, 40
active proposals per request, 3 per contributor, the 10/20 daily write budget, the
7-day receipt replay window and 256-receipt retention, the 7/30/90-day expiry options
and the 1-minute clock tolerance — are **abuse-prevention and product policy**. They
depend on real contributor behaviour and on database cost, not on payload shape, and
nothing in this session's evidence should be read as validating or challenging them.
The parts that are measurable (storage per row, contention, quota bookkeeping cost)
belong to S1b.

## 5. Recommended limit changes

| Limit                                   | Current                | Recommendation                                               | Evidence                                            |
| --------------------------------------- | ---------------------- | ------------------------------------------------------------ | --------------------------------------------------- |
| `proposalBytes`                         | 49,152                 | **Decided: raise to 98,304 before `0013`** (§8, plan §21)    | Finding A: 88,666 bytes at field maxima in Japanese |
| Proposal payload storage ceiling        | none yet               | **Recommend 131,072, provisional until P2 verifies it** (§8) | jsonb text adds at most 627 bytes of separators     |
| C0 control characters in proposal text  | permitted except NUL   | Narrow to tab and newline (coordinated P1 change, Codex)     | §8: 173,866 bytes at field maxima with `U+0001`     |
| `snapshotBytes`                         | 512,000                | Keep; record that it cannot bind                             | Finding B: 335,081 is the reachable maximum         |
| `snapshotForms`                         | 2,500                  | Keep                                                         | Finding C: binds at 7.5x the catalog                |
| `phases`, `stepsPerPhase`, `stepsTotal` | 6/20/40                | Keep                                                         | Finding D: 22 % of the envelope in practice         |
| `videos`, `videoNote`                   | 3, 200                 | Keep                                                         | ≤1.9 KB at maximum                                  |
| Text length limits                      | as set                 | Keep; document the unit                                      | Finding E                                           |
| Request payload ceiling                 | reuses `snapshotBytes` | Introduce an explicit constant                               | Finding B                                           |

Implementation notes for later increments (not changes made here): give the proposal
editor a byte budget and a reachable `payload-too-large` state; build a `Map` from the
snapshot before per-form availability lookups in any list view.

## 6. S1b protocol (execute after P2 is integrated)

To be run on a disposable Neon Preview branch with synthetic accounts only. Never
Production, never real player data. Record the branch, the migration SHA, the runtime
release SHA and the compute size with every result, and report p50/p95/p99 from at
least 200 samples after a warm-up, separating cold-start from warm measurements.

1. **Read and write latency.** `strategy_requests` insert, resolver read by token
   digest, proposal insert, proposal read model, snapshot refresh. Three payload
   sizes each: typical (5 KB envelope / 20 KB snapshot), large (32 KB / 160 KB) and
   the chosen ceiling. Report with and without the pooled connection.
2. **Concurrent proposal submission.** 1, 5, 20 and 50 concurrent contributors against
   one request. Measure conflict rate (`proposal-conflict`, `snapshot-stale`), latency
   under contention, and the handle allocation of §3.2 under 20-way concurrency.
3. **Request resolution latency.** `/r` resolve end to end, cold and warm, including
   capability check and the generic `request-unavailable` path, which must not be
   measurably faster or slower than a hit.
4. **Receipt and quota overhead.** Added latency of the durable command receipt and the
   per-account counters on create, edit, refresh and replace; the cost of a replayed
   command versus a first execution; receipt table growth per 1,000 commands.
5. **Storage growth.** Bytes on disk per request row, per proposal row, per receipt and
   per index, measured with `pg_total_relation_size` at 0, 1,000 and 10,000 synthetic
   requests, to convert the §15 quota numbers into a cost per account.
6. **Lock contention.** Hold time of the request row lock during handle allocation and
   revision bumps; queue depth at 50 concurrent writers; any statement exceeding 100 ms.
7. **Account deletion and recovery cost.** Purge duration and lock profile for an
   account with 30 retained requests and 1,200 proposals; backup, ledger verification
   and restore duration for the same shape; the `rotate-after-restore` duration.

Each item ends with a recorded command, its raw output under
`docs/measurements/strategy-requests-s1b/`, and a line in a findings note of the same
shape as this one.

## 7. Limitations

- Local CPU timings from one warm single-process run on one machine. They bound the
  pure-function cost of a request; they are **not** Production latency and must not be
  compared with a p95 service objective.
- p95 and p99 here include garbage-collection noise; the spread between repeated runs
  of the same case reached 2x in the disclosure sweep.
- Scenario collections are synthetic and seeded. Ownership ratios and recording habits
  are plausible, not observed; no real player distribution exists yet.
- The future-catalog fixtures clone the current catalog, so id lengths and the
  identity-to-form ratio stay at today's values. A real 5x catalog could have longer
  ids, which raises bytes per form (the 80-character worst case is measured separately).
- Compression figures depend strongly on text repetitiveness; both a repetitive and a
  non-repetitive variant are reported for that reason, and neither is used to size a limit.
- No database, network, serialization-over-the-wire, React rendering or browser
  measurement is included. All of that is S1b, S2 or later.
- The quota, expiry, retention and moderation numbers are policy and cannot be
  established synthetically at all.
- The `jsonb` figures in §8 are models computed without a database. They are not
  measurements and must be confirmed against a real server in P2.

## 8. Ceiling verification (closure)

Run with `pnpm measure:ceiling`; raw results in
`docs/measurements/strategy-requests-s1a/ceiling-verification.json`. This section
verifies the accepted decision; it does not change any constant.

### The accepted ceiling holds for every natural-language and escaping case

| Maximum shape, every field saturated        | Compact bytes | ≤ 49,152 | ≤ 98,304 |
| ------------------------------------------- | ------------- | -------- | -------- |
| Latin / non-repeating English               | 31,866        | yes      | yes      |
| Spanish with accents                        | 34,277        | yes      | yes      |
| Mixed Japanese, Spanish, emoji              | 43,775        | yes      | yes      |
| Quotes, backslashes, newlines and CJK mixed | 48,528        | yes      | yes      |
| Emoji only                                  | 60,266        | no       | yes      |
| Quotation marks only                        | 60,266        | no       | yes      |
| Backslashes only                            | 60,266        | no       | yes      |
| Japanese only                               | 88,666        | no       | yes      |
| Permitted C0 control characters only        | 173,866       | no       | **no**   |

Quotation marks and backslashes each cost two JSON bytes per code unit, the same as
emoji, so escaping is bounded by the same factor as encoding. 98,304 leaves 9,638
bytes of headroom over the worst natural-language case, and the measurement harness
could not construct any natural-language envelope that reaches it.

### Compact JSON, `jsonb` text and stored `jsonb` are three different sizes

| Case                             | Compact | `jsonb` text | Text ratio | Binary estimate | Binary ratio |
| -------------------------------- | ------- | ------------ | ---------- | --------------- | ------------ |
| Field maxima, Japanese           | 88,666  | 89,293       | 1.007      | 91,964          | 1.04         |
| Field maxima, control characters | 173,866 | 174,493      | 1.004      | 35,164          | 0.20         |
| Minimal text, maximal structure  | 3,528   | 4,155        | 1.178      | 6,826           | 1.93         |
| Realistic detailed contribution  | 10,635  | 10,960       | 1.031      | 12,080          | 1.14         |

`jsonb_out` writes `": "` and `", "`, so its overhead is **separator bytes bounded by
the structure the schema allows, not a ratio of payload size**: it is at most **627
bytes** for the richest envelope, and it was exactly 627 for every maximum shape
measured. A ratio taken from a small payload (1.178 above) would badly overstate it.
Stored `jsonb` holds strings decoded, so escape-heavy payloads shrink on disk while
structure-heavy ones grow.

### Storage ceiling

A payload at the 98,304-byte application ceiling has a worst `jsonb` text
representation of **98,931 bytes**. The recommended **131,072-byte** storage ceiling
therefore holds with 32,141 bytes of headroom. It stays **provisional until P2**
confirms the separator and key-ordering behaviour on a real server, measures
`pg_column_size` and TOAST at the ceiling, and states in the migration which of the
three sizes the column check measures.

### Residual risk: permitted control characters

Of the 34 code points tested (`U+0000`–`U+0020` and `U+007F`), P1 accepts 33 in
proposal text; only NUL is rejected. `U+0001` is not whitespace, so it survives
`trim()`, and it serializes as the six-byte escape `\u0001` — six bytes per code unit
against the three of CJK. The maximum shape then reaches 173,866 bytes, above both
the application ceiling and the recommended storage ceiling. This is a stuffing
vector rather than anything a player writes. The recommendation is to narrow
`hasInvalidText`/`text()` to reject C0 control characters other than tab and newline,
which brings the worst case back to the all-Japanese 88,666 bytes. That is a
**coordinated P1 change owned by Codex** and was deliberately not made here.

### Reconciliation before P2b merges

`limits.proposalBytes`, the `0013` column check, the request-payload check (which
currently reuses `limits.snapshotBytes`), any API request-body limit, and the
recovery and ledger assumptions about maximum row size must agree, and each must say
which of the three sizes it measures. A mismatch turns an ordinary validation error
into a fail-closed database or restore refusal. Tracked in §21 and §16 of the
technical plan.

### Regression tests after the change

`tests/strategy-requests-s1a.test.ts` pins the measured byte size of every maximum
shape and derives the expected verdict from `limits.proposalBytes`. When the constant
becomes 98,304, the Japanese and emoji cases become acceptance cases with no edit to
the test, and the sizes stay pinned so a fixture or schema drift is still caught.
