# Artwork provenance, UI clarity and Guest links

Audit date: 2026-12-13, `origin/main` at `872cf04`. Read from the repository; Production (Vercel, Blob store) was not queried.

## Artwork provenance

| Asset group                                                                                                         | How it is made                                                      | Origin per the repo                                                                                                                                                                                                        | AI-generated?                                                     |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Character portraits: 325 forms × 3 WebP sizes, served from the public Blob store via `NEXT_PUBLIC_ARTWORK_BASE_URL` | Downloaded and resized by `scripts/portrait.ts`                     | Game art taken from the Another Tier fan database (Cloudinary). Catalog credit: "Another Tier; original rights holder unverified". Permission: "Owner-authorized publication 2026-12-08; third-party rights not verified". | No record of it. It is third-party game art.                      |
| Crest fallback, stage rings, medals, backgrounds, decorative rings                                                  | CSS gradients and inline SVG                                        | Written in code                                                                                                                                                                                                            | No raster art at all                                              |
| Logo, hourglass symbol, favicons and app icons (`public/brand`, 15 files)                                           | Hand-written SVG primitives; PNGs appear to be rasterised from them | "original symbol" per `.gitignore:86`. Who drew it is not recorded; introduced in a commit co-authored by an AI assistant.                                                                                                 | Not an image-generator output. Authorship unrecorded.             |
| Wordmark                                                                                                            | Marcellus Regular outlines                                          | SIL OFL 1.1                                                                                                                                                                                                                | No                                                                |
| Element, weapon and navigation icons                                                                                | SVG paths in `src/components/icon-paths.ts`                         | "Lucide-style" paths from the design prototype                                                                                                                                                                             | Unknown whether verbatim Lucide (ISC) or redrawn; no licence note |
| Sidekick visuals                                                                                                    | Text medallions                                                     | No images                                                                                                                                                                                                                  | n/a                                                               |
| Open Graph images                                                                                                   | None exist                                                          |                                                                                                                                                                                                                            |                                                                   |

Search of the whole repository and all commit messages for image-generator names found nothing tied to a shipped asset. `research/generated/portraits` means "output of the import script", not AI generation.

### Assessment of the moderators' "generated assets" claim

- No AI-generated image was found in the shipped app. On the evidence in the repository the claim, read literally, is not supported.
- The UI design came from an AI-assisted design prototype and 163 of 249 commits carry an AI co-author trailer. A visitor may reasonably read the look of the site as AI-made; that is a statement about how the site was built, not about its images.
- The portraits are the real exposure, and it is a rights problem, not an AI problem. `docs/design-system.md:60` says "Never ship game art", and two lines later records the owner's decision to ship it. `docs/release-2.0-runbook.md:186`: "no redistribution permission was obtained."
- Not determinable from the repo: what the portrait files actually look like (unmodified game art, upscaled or edited), since none are in Git.

### Recommendations

1. Owner decision on portraits: keep them with explicit credit on a Sources and Credits page, or disable them with `NEXT_PUBLIC_ARTWORK_DISABLED=true` and fall back to the crest. The crest fallback already exists and is original.
2. Whatever is decided, the public Credits footer should name the portrait source. Today the credit appears only inside the per-form details dialog.
3. Record who authored the hourglass symbol.
4. Check the icon paths against Lucide and add the ISC notice if they are copies.
5. Resolve the contradiction in `docs/design-system.md:60-62`.

## Character Build preview

- Reachable in Production from the main navigation by one tap. Not gated by any flag.
- On desktop it sits under "Future reference" with a PREVIEW badge. **On mobile the bottom bar shows "Build" with no badge.**
- Banner: "Character Build is not available yet. This is a visual preview. Equipment, grasta, skills and stats are invented samples…"
- Invented content shown: "Starforged {weapon}", "Archive Ring", "Badge of Focus"; "Grasta of Valor", "Grasta of Vigor", "Grasta of Echo"; "Radiant Slash", "Gale Step", "Crystal Ward", "Rally Cry", "Starfall"; five enhancement levels; a three-line "Build check".

The moderators' claim about nonexistent skill and Grasta names is correct. Removal is specified in `integrity-hotfix-plan.md`.

A factual Character Build is feasible later: the EN wiki has Cargo tables for skills (5,270 rows), Grasta (910), weapons (1,160) and armor (388). That is an order of magnitude more data than the character roster, so it should wait for the catalog pipeline and start with one narrow slice. A proposed first increment is in "Part C" below.

## Sorting, filters and wording

| Control                          | What it does                                                                                                                                   | Clear to a player?                       | Recommendation                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| Sort: Name                       | A–Z by companion                                                                                                                               | Yes                                      | Keep                                                                           |
| Sort: Least complete             | Owned forms ÷ total forms per companion, ascending. Most companions have one form, so in practice: missing first, then partial, then complete. | No. "Complete" is not explained.         | Rename to "Missing first"                                                      |
| Sort: Catalog order              | Position in the catalog JSON file: alphabetical, with recent additions appended. Not release date, not in-game order.                          | No, and it is nearly identical to Name.  | Remove now. Replace with "Newest first" once release dates are in the catalog. |
| Stellar filter: Not yet          | Excludes awakened forms and forms marked ineligible. Includes unowned forms and all 179 unknown forms.                                         | No                                       | After the catalog update, limit to eligible forms                              |
| Light / Shadow filter            | The form's fixed alignment, not the player's points                                                                                            | Mostly                                   | Keep                                                                           |
| Style chips NS / AS / ES / Alter | Standard game abbreviations                                                                                                                    | Yes for players                          | Keep                                                                           |
| Progress: "x / 153 verified"     | 153 is the count of forms with `stellar: true` in the catalog                                                                                  | Misleading until the catalog is complete | Fixed by the catalog update                                                    |

No sort or filter option has help text; the only tooltips are hover-only `title` attributes, which do not exist on touch screens.

The moderators' "sorting features with no clear function" is a fair description of "Catalog order" and, to a lesser degree, "Least complete". The implementations are not broken.

Internal vocabulary visible to players, to be replaced: "Candidate", "Candidate · seen in owner screenshots", "Historical", "Not in this candidate list", "User-defined · team-local", "Future reference", "(observed)", "Eligibility unconfirmed", "Not verified in this catalog", "{n} owned forms are outside this catalog" followed by raw IDs.

Not done: a click-through of every control in the live app at mobile and desktop sizes. The table above comes from reading the code.

## Guest links

Reported by a Reddit user: the Guest link is extremely long. **Reported by players**; the cause is **confirmed by code inspection** (`src/features/collection/share.ts`).

- Format: `#collection=1.` + base64url(gzip(JSON)). The JSON spells out every owned form ID. Nothing is sent to the server.
- The hard limit is 6,000 characters for the whole link.
- Signed-in links are `/s#s=<32-character token>`, constant length, revocable, with expiry.
- The share dialog does not tell a guest that the link carries the whole collection or that signing in gives a short link.

### Measured lengths (2026-12-13)

Method: a throwaway Node 24.22.1 script repeated the exact steps of `encodeShare` (`CompressionStream("gzip")`, base64url) on synthetic collections drawn with a fixed seed from the 332-form catalog, with the page URL `https://edenforge.vercel.app/`. "Everything" means a rarity on every owned form, Stellar Awakening on 60% of the eligible ones and Light/Shadow points on 70% of the companions. The same collections were then encoded with a prototype of the compact format described below. Lengths are whole links in characters. Measured in Node, **not in a browser**; browsers use the same compression API, so a difference of a few characters is possible.

| Synthetic collection                                 | Current link, ownership only | Current link, everything | Compact prototype, ownership only | Compact prototype, everything |
| ---------------------------------------------------- | ---------------------------- | ------------------------ | --------------------------------- | ----------------------------- |
| Small, 40 forms                                      | 435                          | 662                      | 103                               | 201                           |
| Medium, 150 forms                                    | 1,066                        | 1,813                    | 103                               | 334                           |
| Large, 250 forms                                     | 1,613                        | 2,750                    | 103                               | 441                           |
| Every form, 332                                      | 2,049                        | 3,513                    | 55                                | 474                           |
| Medium plus two form IDs missing from the dictionary |                              | 1,822                    |                                   | 421                           |

Reading the numbers:

- The first audit estimated about 1,300, 2,800 and 4,100 characters. The measured links are somewhat shorter but the conclusion holds: a typical link is between one and three thousand characters.
- Discord's standard message limit is 2,000 characters (platform fact, not re-checked today). A medium collection with everything is close to it and a large one exceeds it, which matches the complaint.
- With the compact format the ownership part has a fixed cost (one bit per form in the dictionary). Light/Shadow points dominate what is left: one byte for each companion that has points.

### Compact format (design, not implemented)

Superseded by the fuller specification in `ux1-compact-guest-links.md`, which also preserves unowned entries with progress. The table below is the prototype that produced the measurements.

| Element                    | Proposal                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prefix                     | `#collection=2.`; `#collection=1.` keeps decoding forever with the current code                                                                                                                                                                                                                                                                                                      |
| Dictionary                 | A committed, frozen, append-only list of form IDs and a second one of identity IDs. A form's number is its line in that list and never changes. New forms are appended in the release that adds them. A test fails if an existing line moves or disappears.                                                                                                                          |
| Why not catalog positions  | The catalog array is alphabetical with insertions, so positions shift whenever a form is added. A link made before an addition would silently point at other characters.                                                                                                                                                                                                             |
| Payload                    | One flags byte (rarity, Stellar, points, compressed, escape list); the number of dictionary entries covered; one ownership bit per entry; 3 bits of rarity per owned form (0 = not recorded); 2 bits of Stellar per owned form (absent, false, true); for points, one presence bit per identity plus one byte when present. Raw DEFLATE over the body only when it makes it shorter. |
| IDs outside the dictionary | An escape list in JSON at the end, so collections holding unknown or future IDs still round-trip. Costs about 90 characters for two IDs in the measurement.                                                                                                                                                                                                                          |
| Decoding                   | Produces the same `Collection` object and passes it through the same `collectionSchema` as version 1. A link that covers more entries than the running build knows is treated as coming from a newer catalog and asks for a reload; it is never guessed.                                                                                                                             |
| Risk                       | A mistake in the dictionary is permanent. It needs its own review and a round-trip test over every form before the first link is issued.                                                                                                                                                                                                                                             |

No third-party shortener and no anonymous server storage are proposed.

Cheapest step today, independent of the format: one sentence in the dialog saying the link contains the whole collection and that signing in gives a short, revocable link (hotfix item H6).

## Part C: research for later increments (nothing implemented)

### Roster image export

Older community checklists were shared as pictures. An image also sidesteps every link-length limit.

- Rendered in the browser on a canvas from the Guest or Cloud collection and the catalog. No upload, no server.
- Content: a grid of owned forms (optionally all forms with unowned ones dimmed), style and rarity markers, Stellar Awakening marker, a footer with "EdenForge", the catalog review date and the unofficial-fan-project line.
- Size: 332 tiles at 96 px in 12 columns is about 1,150 × 2,700 px, comfortably inside canvas limits. The grid must be laid out from the count, since the roster grows.
- Output: `canvas.toBlob` to PNG, offered through the Web Share API where it exists and as a download elsewhere. The existing link stays; the image is an addition, and the screen keeps a text alternative.
- First version without portraits: crest and name tiles are original art and need no rights decision. Portraits: the owner keeps the existing artwork (D3), with redistribution rights still unresolved. They are also served from another origin, so drawing them needs cross-origin headers on the Blob store, otherwise the canvas cannot be exported. **Not yet verified** whether those headers are set.

### A factual Character Build: first increment

The removed preview invented equipment, Grasta and skills. A first factual version should show nothing EdenForge cannot source.

| Increment           | Content                                                                                                                                                                                                                     | Data needed                                                                                                                                              | Depends on                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1. Character sheet  | Per form: weapon type, armor type, element(s), Light/Shadow, personalities, Stellar Awakening eligibility, rarity range, class names by rank, plus the player's own recorded rarity, awakening, points and a free-text note | Fields the catalog already has, corrected after review (about 840 personality tags are missing today), plus class names (about 1,480 rows in the source) | The reviewed catalog update; no new kind of data source   |
| 2. Weapon and armor | Pick a weapon and an armor from a reviewed list filtered by the form's weapon and armor type                                                                                                                                | About 1,160 weapons and 390 armor entries: name, type, level, base stats                                                                                 | The maintenance pipeline and the wiki maintainers' answer |
| 3. Grasta           | Pick Grasta; personality-linked ones filtered by the form's personalities                                                                                                                                                   | About 910 rows                                                                                                                                           | Correct personalities from increment 1                    |
| 4. Skills           | Names and unlock conditions only                                                                                                                                                                                            | About 5,270 rows; descriptions are prose and should not be copied                                                                                        | Last                                                      |

Increment 1 is deliberately small: it reuses one catalog file, adds one field (classes) and ships no calculator, so every value on screen traces to one reviewed fact.

### Catalog freshness display

`data/catalog-manifest.v1.json` already holds `reviewedThrough: "3.18.0"` and `reviewDate: "2026-12-04"`, but the app does not show them. If they are shown, keep the game version, the review date and the coverage on separate lines; `reviewedThrough` alone must not be presented as "complete through 3.18.0" (see `source-evaluation.md`).

- Show one line where players look for it (collection footer and the Sources and Credits page): "Character data checked on {date}." Add "through Global version {x}" only once that version is confirmed from an official source; see `source-evaluation.md`.
- Stellar Awakening goes stale fastest, so it gets its own date.
- Sidekicks get their own date.
- When the review date is more than about three weeks old, add "Newer characters may be missing." Computed in the browser from the static date; no network call.
- Forms without a verified value keep saying "Not verified yet" instead of looking complete.

### Player-submitted corrections

No new infrastructure and no anonymous intake.

- A "Report a data error" link on each form's details opens a pre-filled GitHub issue from an issue form: form ID, field, current value, expected value and a **required source link**.
- An e-mail alternative for players without a GitHub account depends on the contact address the owner has not chosen yet.
- A report is a lead, not evidence. It is accepted only when the cited source supports it, and the accepted source goes into the evidence record. Reports without a source stay open as "reported by players".
- Nothing is applied automatically. Credit is optional and opt-in.
