# UX1: compact Guest links, technical specification

Status: specification for review. Nothing is implemented. It is not part of GD1-A. Evidence labels as in `catalog-integrity-audit.md`.

## Problem

A Guest link carries the whole collection in the URL fragment: `#collection=1.` + base64url(gzip(JSON)). Players report links that are too long (**Players**). Measured in Node on synthetic collections, the link is 435 to 3,513 characters; a prototype of the format below gave 55 to 474 (**Code**, `artwork-and-ux-audit.md`). Those numbers come from a Node experiment, not from production or a browser.

## What the current format carries (Code)

- `share.ts` `encodeShare` keeps only entries with `owned: true` and the points of every identity. `snapshotOf` (the share dialog) keeps owned forms, optionally their rarity and awakening, and the points of owned identities only.
- `decodeShare` accepts only `#collection=1.`, rejects fragments over 6,000 characters or outside base64url, bounds decompression to `maxCollectionBytes` (512,000) and validates with `collectionSchema`.
- Any fragment starting with `#collection` opens the read-only shared view (`hash.ts`). An unknown version produces "This collection link uses an unsupported format." Nothing is written to the viewer's storage.

So today's links already drop unowned entries that hold progress. UX1 must not lose more, and it should be able to carry everything the `Collection` contract allows, so that a future option to include them needs no new format.

## Requirements

| #   | Requirement                             | How the design meets it                                                                                                                                                                                                                                                 |
| --- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Keep v1 decoding forever                | `decodeShare` dispatches on the prefix; the v1 path is unchanged and keeps its tests and fixtures.                                                                                                                                                                      |
| R2  | Immutable, versioned ID dictionary      | `data/share-dictionary.v1.json`: two arrays, `forms` and `identities`. Entries are only ever appended. The dictionary version is part of the prefix.                                                                                                                    |
| R3  | Never use catalog array positions       | The dictionary is a separate committed file. A test fails if an existing entry moves, changes or disappears, or if a catalog form or identity is missing from it.                                                                                                       |
| R4  | Unknown IDs survive                     | An escape section carries IDs that are not in the dictionary, as length-prefixed strings that must match `stableId`. At most 64 escaped IDs, each up to 80 characters. Over the limit, the link is refused with the existing "export as JSON" message, never truncated. |
| R5  | Entries for unowned forms with progress | Each form slot has 2 bits: absent, `owned: false`, `owned: true`. Rarity and Stellar are recorded for every present slot, not only owned ones.                                                                                                                          |
| R6  | Absent versus false Stellar             | 2 bits per present slot: absent, `false`, `true`.                                                                                                                                                                                                                       |
| R7  | Absent versus zero points               | One presence bit per identity slot, then 8 bits when present. 0 and absent stay distinct.                                                                                                                                                                               |
| R8  | Every rarity state                      | 3 bits: 0 = absent, 2 to 5 as values. The values 1, 6 and 7 are invalid and reject the link.                                                                                                                                                                            |
| R9  | Round-trip the full contract            | Property test: random valid `Collection` values, including unknown IDs, `owned: false` entries, every rarity and Stellar state and points 0 to 255, satisfy `decode(encode(c))` deep-equal to `c`. Every decoded result still goes through `collectionSchema`.          |
| R10 | Safe rejection                          | Fixed-size header checked before any allocation; declared counts must fit the payload length; trailing bytes, truncation, invalid bit patterns and schema failures all produce the existing "damaged" message.                                                          |
| R11 | Bounded work                            | Fragment limit kept at 6,000 characters. Inflated body capped at 64 KB, enough for 2,500 entries per the existing schema limit. Declared slot counts capped at the dictionary length the decoder knows.                                                                 |
| R12 | Real browser lengths                    | Measure in Chromium, Firefox and WebKit through the existing Playwright setup: build the link in the page, read `location.href.length`, open it, and compare the decoded collection.                                                                                    |
| R13 | Older deployments                       | Before v2 links are produced, ship a release that can decode them, and only later switch the encoder (see "Rollout"). An older build that still meets a v2 link shows "unsupported format" and writes nothing.                                                          |
| R14 | Rollback                                | Rolling back the encoder makes new links v1 again. Rolling back below the decoder release leaves existing v2 links unreadable on that build only, which is why the two releases are separate.                                                                           |
| R15 | Privacy and read-only                   | Unchanged: fragment only, never sent to the server, decoded view is read-only and never written to storage.                                                                                                                                                             |
| R16 | No new services                         | No hosted storage, no shortener, no runtime service, no new dependency (`CompressionStream("deflate-raw")` is in all supported browsers; verify in R12).                                                                                                                |

## Format

```
#collection=2.<dictionary version>.<base64url payload>

payload  = header, body                       (body optionally deflate-raw; flag bit)
header   = version byte (1), flags byte, formSlots (varint), identitySlots (varint),
           escapedForms (varint), escapedIdentities (varint)
flags    = rarity present | stellar present | points present | deflated | reserved bits must be 0
body     = form slots:     2 bits each (absent / unowned / owned)           × formSlots
           rarity:         3 bits per present slot                           (if flag)
           stellar:        2 bits per present slot                           (if flag)
           points:         1 presence bit per identity slot, 8 bits if set   (if flag)
           escaped forms:  [len, id bytes, 2-bit state, 3-bit rarity, 2-bit stellar] × n
           escaped points: [len, id bytes, 8-bit value] × n
```

- `formSlots` is the index of the last used dictionary entry plus one, so a collection that only holds early forms stays short and the link does not grow when the dictionary grows.
- A decoder that knows fewer dictionary entries than `formSlots` refuses the link and says it comes from a newer EdenForge. Reloading picks up the new build. It never guesses.
- The two-bit state costs 83 bytes for 332 forms before compression. The prototype used one bit; the spec pays for R5. Expect roughly 15 to 40 characters more than the prototype for a full collection. To be confirmed in the benchmark.

## Benchmark plan

Synthetic data only, fixed seed, in `.playwright-cli/` or `tests/`:

| Collection       | Shape                                                                            |
| ---------------- | -------------------------------------------------------------------------------- |
| Small            | 40 owned forms, ownership only and with everything                               |
| Medium           | 150 owned                                                                        |
| Dense            | 300 owned, every rarity, Stellar on all eligible forms, points on every identity |
| Sparse           | 30 owned spread across the whole dictionary                                      |
| Unowned progress | 50 `owned: false` entries with rarity or Stellar                                 |
| Escapes          | 10 unknown IDs                                                                   |
| Worst case       | Every dictionary entry present with every field, plus 64 escapes                 |

Report v1 and v2 lengths per browser, encode and decode time on a mid-range phone profile, and the size of the payload after inflation.

## Rollout

1. **Release A:** add the dictionary file, the decoder and its tests. The encoder still writes v1.
2. **Release B**, at least one release later: the encoder writes v2. The share dialog shows the new length and keeps the explanation added in HF1.
3. **Rollback:** revert B to go back to v1 links. Reverting A after B shipped would make v2 links unreadable, so A is only reverted if no v2 link has been produced.

## Tests

- Dictionary immutability and catalog coverage (R2, R3).
- v1 fixtures from earlier releases still decode byte for byte.
- Property round-trip (R9) and a fuzz test of truncated, oversized and random fragments (R10, R11).
- Unknown dictionary version and too many slots give the right messages (R13).
- Browser check (R12) at 390 × 844 and desktop: create, copy, open in a separate context, compare, confirm nothing written to storage.

## Open questions for review

- Should the share dialog offer to include `owned: false` entries with progress? The format allows it; v1 never did.
- Dictionary file location and who may append to it: proposed in `data/`, appended in the same PR that adds a form, checked by `catalog:verify`.
