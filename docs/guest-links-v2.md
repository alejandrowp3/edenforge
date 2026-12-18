# Compact Guest links (format version 2)

Status: **Release B**. The Share action creates version 2 links (`createShareLink` in `share.ts`). Before returning a link it decodes it again; if the compact encoder fails or the result does not decode, it falls back to a version 1 link. Version 1 links stay readable for good. Release A (decoder and tests) shipped first.

This specification is the final version of the accepted baseline in the game-data research (`docs/game-data/ux1-compact-guest-links.md`, PR 51), with the review amendments.

Code: `src/features/collection/share-v2.ts` (codec), `share-dictionary.ts` (dictionary), `share.ts` (version dispatch). Tests: `tests/share-v2.test.ts`. Browser check: `tests/browser/guest-links-v2.mjs`.

## Two contracts

- **Collection storage contract** (`progressSchema`): everything a device stores, including entries for forms the player does not own that still carry rarity or Stellar values, and points for any identity.
- **Published Guest snapshot** (`snapshotOf`): what the share action chooses to publish. Owned forms only, with rarity and awakenings as the player selects, and points of owned identities only.

The v2 codec can carry the full storage contract and encodes exactly the collection it is given. Choosing what to disclose stays with the caller. The share action keeps using `snapshotOf`, so v2 never publishes anything v1 would not. A test checks that v1 and v2 decode identically for the same snapshot.

## Fragment and frame

```
#collection=2.<base64url frame>
```

- base64url without padding. Only the canonical encoding is accepted: unused trailing bits must be zero, and a length of 1 mod 4 is rejected.
- The fragment may be at most **6,000 characters**, the same cap as v1. A frame is at most **4,500 bytes**.

Frame:

| Byte | Field              | Rule                                                                                                  |
| ---- | ------------------ | ----------------------------------------------------------------------------------------------------- |
| 0    | Format version     | Must be `2`.                                                                                          |
| 1    | Dictionary version | Must be known to this build, or the link is rejected as "made by a newer version".                    |
| 2    | Flags              | Bit 0: body is zlib-compressed (`CompressionStream("deflate")`). Bits 1–7 are reserved and must be 0. |
| 3…   | Body               | Raw, or zlib-compressed when bit 0 is set.                                                            |

Compression uses the zlib `deflate` format. It has the same browser support as the `gzip` format v1 already depends on: verified below in Chromium, Firefox and WebKit, all of which also support `deflate-raw`. The encoder uses compression only when it shortens the body. An uncompressed body is always valid, which is the fallback for an environment without `CompressionStream`. If a build that cannot inflate meets a compressed link, it says the browser cannot open it, and does not guess. A compressed body may inflate to at most **32 KiB**; anything larger, junk after the zlib stream, or a corrupt stream is rejected.

## Body

All integers are unsigned LEB128 varints, **canonical**: no redundant final zero group, and at most 3 bytes. A bit section is packed most significant bit first within each byte and padded with zero bits to the byte boundary. Non-zero padding is rejected.

```
formSlots      varint   F ≤ 4096 and ≤ this build's dictionary form count
identitySlots  varint   I ≤ 4096 and ≤ this build's dictionary identity count
bit section:
  F × 2 bits   form state per dictionary slot: 0 absent, 1 entry not owned, 2 owned, 3 invalid
  per present slot, in slot order: 3 bits rarity (0 absent, 2–5; 1, 6, 7 invalid)
                                   2 bits Stellar (0 absent, 1 false, 2 true, 3 invalid)
  I × 1 bit    points present per identity slot
  per present identity, in slot order: 8 bits points (0–255)
  zero padding to the byte boundary
escapedForms   varint   ≤ 64
  each: 1 byte length (1–80), ID bytes (must match the stable ID pattern),
        1 byte: bits 7–6 state (1 or 2), bits 5–3 rarity, bits 2–1 Stellar, bit 0 reserved = 0
escapedPoints  varint   ≤ 64
  each: 1 byte length (1–80), ID bytes, 1 byte points
end of body             no trailing bytes
```

Canonical rules (the encoder always produces them; the decoder rejects anything else):

- F and I are minimal: if F > 0, slot F−1 is present; if I > 0, identity slot I−1 has points.
- Escaped IDs are in strictly increasing byte order, which also rules out duplicates.
- An escaped ID may not repeat a slot entry in the same link. It may not be a dictionary ID inside the link's own slot range (index < F, or < I for points), because the encoder knew that entry and must use its slot. An ID beyond the slot range is accepted: it was escaped by a build that did not know it yet, and the link stays readable after the dictionary grows.

Absent and false Stellar stay distinct, as do absent and zero points. All rarity states are kept, and so are entries for forms the player does not own that hold progress.

**Limits on the result.** At most 4,096 + 64 form entries and 4,096 + 64 point entries, which the collection schema further limits to 2,500 each. Every decoded result goes through `collectionSchema`. A collection outside these limits (more than 64 unknown IDs, or a frame over 4,500 bytes) is refused with the existing "export it as JSON" message. It is never truncated.

**Allocation.** Each count is checked against its bound and against the remaining input before the work or allocation it controls. The only allocation sized by input is the form state array, at most 4,096 bytes, after both checks.

## Dictionary

`src/features/collection/share-dictionary.ts` holds version 1: every catalog form ID and identity ID, sorted by ID, frozen on 2026-12-13 (332 forms, 217 identities). It is **not** the catalog array, and the catalog's order never matters.

Rules:

1. Existing entries and their indexes are permanent. Nothing moves, changes or is removed, including entries for forms later withdrawn from the catalog.
2. Entries are only appended. An append happens in the same reviewed change that adds the IDs to the catalog, and is recorded as a new revision (`revisions`: number, form and identity counts, date).
3. A test freezes a SHA-256 hash of each revision's entries. Changing an existing entry fails it. Another test fails when a catalog form or identity has no slot, so a catalog addition cannot ship without appending.
4. A new dictionary version would only be needed to reset the order (never planned). Decoders keep every version they have ever known.

**A decoder that knows the dictionary version but fewer entries** than the link uses (F or I beyond its list) rejects the link: "made by a newer version of EdenForge. Reload the page and try again." It never guesses or drops entries.

## Release and rollback

| Step                                                 | What ships                                                                                                                               | Rollback                                                                                                                                                                                                      |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Release A** (this PR)                              | Dictionary revision 1, the decoder, version dispatch, the test encoder, tests and the browser check. The share action still produces v1. | Safe to revert: no player has a v2 link, and v1 is untouched.                                                                                                                                                 |
| **Release B** (separate review, after A is deployed) | The share action produces v2.                                                                                                            | Reverting B brings back v1 links. Existing v2 links keep working on any build that has A.                                                                                                                     |
| **Each later dictionary revision**                   | Appended entries, shipped together with the catalog change.                                                                              | Links that use the new slots can only be read by builds with that revision. Reverting a deployment to an earlier build makes those links show "made by a newer version" on that build until it is redeployed. |

So deploying the decoder first is necessary but not enough. Rollback is safe only to a build that knows every dictionary slot existing links use. Any rollback below a dictionary revision must be weighed against the v2 links created since that revision shipped. Release notes record each revision with its date and counts.

Older builds that predate Release A show the existing "This collection link uses an unsupported format" message for any v2 link, and write nothing.

## Browser verification (Release A)

`node tests/browser/guest-links-v2.mjs http://127.0.0.1:<port> --engines=chromium,firefox,webkit --runs=5`, against a local production build with synthetic data. It checks:

- `CompressionStream` and `DecompressionStream` support for `gzip`, `deflate` and `deflate-raw`.
- That the public share action still produces a `#collection=1.` link.
- For each collection, it opens the v1 link and both v2 variants in fresh contexts, checks the owned-form count shown, no storage writes and no console errors, and compresses the body with the browser's own `CompressionStream`.

Results from 2026-12-13 are in the PR description. They are local measurements on one machine, not production results. The 86.5% figure from the earlier Node experiment is not a claim of this release.

## Errors shown

| Case                                                  | Message                                                                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Unknown prefix or version                             | This collection link uses an unsupported format.                                                                |
| Over 6,000 characters or not base64url                | This collection link is invalid or too large.                                                                   |
| Anything malformed                                    | This collection link is damaged or contains invalid collection data.                                            |
| Unknown dictionary version or slots beyond this build | This collection link was made by a newer version of EdenForge. Reload the page and try again.                   |
| Compressed link, no decompression support             | This browser cannot open compressed collection links. Try a current version of Chrome, Edge, Firefox or Safari. |
