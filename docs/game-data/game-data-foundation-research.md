# Game Data Foundation: AECheck, Grastas, equipment and a maintainable update path

Research report, 2026-12-16. Research only: no code, schema, catalog or deployment was changed. It builds on `docs/team-builder-catalog-readiness.md` and `docs/game-data/` (source evaluation, decisions D1 to D8), and does not repeat them.

Labels: **Verified** (read on a page or in code, cited), **Prior** (established by earlier EdenForge research, cited), **Hypothesis**, **Unknown**.

## 1. Summary

1. **AECheck is not ahead of us on Grastas or equipment. It has no such catalog.** Its processing repository defines six tables (`characters`, `buddies`, `dungeons`, `translations`, `bosses`, `videos`) and nothing for Grasta, weapons, armor, badges or ores. In its front end, "Grasta" is a per-character progress step of 0, 1 or 2 (three icons), shown only for characters that have dungeons. Equipment-aware shared builds are an open space, not a feature to catch up on. (Verified, section 2.)
2. **The best structured source for that data is the English Another Eden Wiki's Cargo tables, and its access terms are the real blocker, not engineering.** Earlier research measured Cargo tables for `Grasta` (910 rows, 16 fields), `Weapons` (1,160), `Armor` (388), `SidekickEquipment` (43) and `HeroSkills` (5,270). The wiki text is stated to be CC BY-SA 4.0, but its `robots.txt` asks AI assistants acting for a user (Claude-User and others) to stay out, and decision D6 suspends assistant-driven access until the maintainers answer. (Prior, section 3.)
3. **Recommended route:** an operator-run, local, human-reviewed pipeline that publishes small versioned JSON files per domain, and one permission request that covers exactly what we need. Until permission exists, build and validate the model with a small, owner-verified pilot sample so the sharing feature can ship end to end without a bulk copy. (Sections 5 to 7.)
4. **One thing needs owner action first:** the maintainers' message (`docs/game-data/wiki-maintainers-message.md`, D4) is a draft that only the owner can send. It should now also ask about Grasta, weapon and armor tables. Section 9 lists this and the other decisions.

## 2. AECheck, from its two repositories

Both are MIT-licensed (GitHub API, `license.spdx_id`). Read on 2026-12-16 through the GitHub API.

| Item | Finding | Evidence |
| --- | --- | --- |
| Data repository | Go CLI (Cobra), 8 commits, pushed 2026-12-03, README says "Windows only" because image extraction uses a mobile emulator | `aecheck-data-process/README.md` |
| Sources it names | Raw application (emulator, images), altema.jp (JP), AE Wiki (EN), Seesaa Wiki, Another Tier (tier reference) | same README, "Major data reference" |
| How it reads the wiki | HTML scraping with CSS selectors (`#main-page-new-content .char-time-block`, `div.character-weapon table tr`, `div.character-class td`, info panels by label). The README states the wiki has had Cloudflare protection since April 2026, so the CLI is semi-automatic: a browser opens, a person solves the challenge, then presses Enter | `internal/logic/parse/aewiki.go`, README "Limitation" |
| Commands | `update-character`, `update-buddy`, `update-recent`, `update-tier`, `compare-lottery`, `seed` | `cmd/*.go` |
| Tiers | Three plain-text lists (Altema, Seesaa, Another Tier) maintained by hand, then converted by a skill into JSON | `data/*.txt`, `.agents/skills/update-tier/SKILL.md` |
| Update trigger | A checkpoint file of the last seen wiki page IDs, plus Windows scheduled-task scripts named `watch-notice-update.ps1` and `run-update-recent.ps1` (names only; I did not read them) | `data/last-check.json`, `scripts/` |
| Tables | `characters` (id, code, category, style, light/shadow, max manifest, awakened, alter, personalities, dungeons, buddy, tier, wiki URLs), `buddies`, `dungeons`, `translations` (ko/en/ja), `bosses`, `videos` (YouTube, status queued/analyzed/discarded/failed, `party` as character IDs) | `docs/db-table.md`, `schema.sql` |
| Front end state | `{ inven, manifest, grasta, staralign, buddy, weaponTempering }`, each a list of numbers; Grasta is `step*10000 + id` with step 0 to 2 | `aecheck-front/src/types/global.d.ts`, `components/molecules/character/Grasta.tsx` |
| What it does not have | No skills, stats, weapons, armor, badges, Grasta catalog, ores, loadouts, or shareable teams. Its video hall links a boss to a party of characters read from YouTube | schema, front-end tree (171 files) |

What it gives EdenForge:

- **Process ideas worth reusing:** a checkpoint of what was last seen, a dry-run mode (`--dry-run`, `-dryrun`), keeping tier opinions as small hand-edited lists, a human step where a bot check appears, and tests for the parsers (`aewiki_test.go`).
- **A warning:** its extraction depends on page layout (CSS selectors and cell positions such as `td.Eq(7)`), which breaks when the wiki changes. The Cargo tables are a more stable shape than HTML.
- **A possible collaboration:** a stable ID crosswalk and, separately, a cleared export. The MIT licence covers the code, not the upstream data or APK-derived images (Prior: `team-builder-catalog-readiness.md`).
- **A competitive note:** its new video hall (boss to party) moves toward strategy sharing, though without equipment. Our difference is builds, equipment and requests, not the character list.

I did not read `compare_lottery`, the batch logic or the i18n files in detail, and I did not run anything.

## 3. Sources: what exists, what each allows

| Source | Grasta / equipment content | Terms and access | Status |
| --- | --- | --- | --- |
| **EN Another Eden Wiki** (`anothereden.wiki`, MediaWiki 1.43.9 with Cargo) | Cargo tables measured on 2026-12-13: `Grasta` (910 × 16: name, Stat1/Value1, Stat2/Value2, Effect, Upgrade, Type, Obtain, Tier, Connection, Awakened, Personality, Shareable, Unreleased), `Weapons` (1,160 × 15, game `Id`, Atk, MAtk, manifest levels and dates), `Armor` (388 × 8), `SidekickEquipment` (43 × 9), `HeroSkills` (5,270 × 14). Grasta rows have no game ID | Text stated as CC BY-SA 4.0 (Prior). `robots.txt`: `Content-Signal: search=yes,ai-train=no,use=reference`, and Disallow for named AI agents including ClaudeBot and Claude-User (Verified again 2026-12-16 by a research agent). Automated clients get HTTP 403 (Verified). Images are not covered by the wiki licence (Hypothesis, game art belongs to the publisher) | **Gated by D4, D6, D7.** Best structure, access unresolved |
| **Seesaa Wiki (JP)** `anothereden.game-info.wiki` | Item and equipment categories exist; counts and table shape not established | A fetch summary says CC BY-NC-SA 4.0 (Hypothesis: re-read the licence text on the page). Earlier research: no AI-specific `robots.txt` rule (Prior) | Cross-check source. NC and SA matter if EdenForge ever has ads or a paid tier |
| **Altema** `altema.jp/anaden` | Prior research names its Grasta, ore, special Grasta, Sidekick equipment and Zone tables as hand-maintained references | HTTP 403 to automated fetch, including `robots.txt` (Verified twice). Terms unread | Owner must read the terms in a browser. Reference only until then |
| **Gacha.gg** | Shows "Items 5,277" for Another Eden, plus weapons and items lists | Footer has Privacy, About, Contact only; no terms, export or API found (Verified). Absence of terms is not permission | Coverage cross-check, no scraping |
| **Another Tier** | Characters, tiers, filters. No equipment catalog | No terms or API found. Tier ranks are opinion | Link out; do not ingest |
| **Anaden Gear** (`anaden-gear.vercel.app`) | Structured gear search; About page says partial coverage and rights retained | Prior: promising collaboration lead | Ask for a cleared export |
| **Grasta guide repository** `GGobugiTheSquirtle/glaster-guide` | KR, JP and EN references on Grastas | Code MIT; guide text CC BY-NC-SA; images held separately (Prior) | Reference only |
| **Official WFS notices, Steam news API, game client** | Release triggers; the client is the authority for labels, variants and slot behaviour | WFS site policy restricts copying its text and illustrations without permission; no fan-content or dataset licence found (Verified: `wfs.games/sitepolicy/en.html`) | Primary evidence, owner-observed |

No standalone open dataset of Grasta or equipment was found on GitHub. Only the first page of two search result lists was visible, so this is not exhaustive. I did not search for an "Encounter Simulator" repository separately.

**Disclosure.** During this research my delegated research agents made four requests that reached the EN wiki: two page fetches (the front page and `Special:Version`), one fetch of `robots.txt`, and two attempts at Grasta pages, all of which answered HTTP 403, plus one `robots.txt` read. No wiki content was obtained. They contradict decision D6 (assistant-driven access suspended) and should be added to what the owner tells the maintainers. Altema and Seesaa pages were also requested by agents (Altema 403, Seesaa readable); neither has an AI-specific rule that I read. I will not make further requests to the wiki.

## 4. Game mechanics: what is established

Only items read on a page. Everything else is Unknown and must be confirmed against the Global client by the owner.

- **Verified (player guide, translated, 2025-05 and a 2021 community FAQ):** Grasta categories include Attack, Life, Support and Special. Usable slots grow with story progress and with a character's Light/Shadow value; the 2021 FAQ says one extra slot at 200. Each style (NS, AS, ES) has its own equipment and Grasta setup. Some effects add, some multiply, some do not stack (only the higher of identical effects applies). "P-Grasta" are party Grastas whose effect reaches every character who meets a weapon, personality or attribute condition. Manifest weapons boost one specific style of a character. Some Another Dungeons drop Grasta and enhancement ore. (Source: note.com guide and the community FAQ, both opened by a research agent; 2021 material may be outdated.)
- **Prior (`team-builder-domain-research.md`):** secondary documentation lists extra skill, badge and Grasta slots at 80, 120 and 200 Light/Shadow points, and a 255 point cap, to be re-verified. Sidekicks have Main and Sub positions and their own equipment.
- **Hypothesis:** Valor Chant (VC) Grasta is character-specific and True VC is an upgraded form; weapon-specific and personality-shared Grastas exist (the wiki `Grasta` table has `Personality`, `Shareable` and `Connection` fields, which suggests this). Not read in a rule text.
- **Unknown:** exact slot counts per character and per progression step; what True VC is and how it is obtained; ore and enhancement mechanics; armor, accessory and badge slot rules; True Manifest and Weapon Tempering details; Global versus Japan-only status of each; the effect of Tier T1 to T3 on stacking. A snippet-only mention that a reworked "Another Eden Begins" release is planned on other platforms was not opened and is out of scope.

### Manifest weapons (Manifest, True Manifest, Weapon Tempering)

Requested by the owner as part of this scope. What the evidence says:

- **How AECheck models them (Verified, code):** `max_manifest` is 0 (none), 1 (Manifest) or 2 (True Manifest) per character form, and `custom_manifest` marks Weapon Tempering ("custom manifest" in its schema). The front end tracks both as progress: a Manifest tab (not owned, needs class change, incomplete, completed) and a Weapon Tempering filter. It stores no weapon records, stats or effects, only that a form has the feature and how far the player got.
- **How the EN wiki models them (Prior, Cargo, 2026-12-13):** they live inside the `Weapons` table (1,160 rows, game `Id`), with fields `SkillEnhance` (a list), `MLevel` and `MDates`, `TLevel` and `TDates`, and `mTrueUnreleased`. So manifest, true manifest and tempering levels appear to be per-weapon attributes with release dates, not separate tables. Hypothesis until the schema is read by the owner.
- **Mechanics (Verified, a 2021 FAQ, may be outdated):** a manifest weapon boosts one specific style of a character. It raises base damage and adds effects to the two skills on that style's 5-star board once the potential is unlocked, after a story fight and levelling the weapon to 10. A snippet-only source (not opened) says tempering was added in May 2025, giving some manifest weapons slots for purchasable upgrade items.
- **Unknown:** the exact True Manifest unlock and effects; the tempering slots and items; which weapons have each; Global versus Japan-only status; how a manifest weapon interacts with Grasta restrictions.

Modelling consequence: a manifest weapon is a weapon definition tied to one character form, with a manifest level and, where it applies, a tempering state held in the player's build, not in the catalog. The catalog records which forms can have Manifest, True Manifest or Tempering and the release version of each, so a shared build can say "needs True Manifest on this form". The "can I build this?" comparison should include it. The existing Collection already tracks per-form progress, so the player's own manifest state should reuse that rather than a second store (to be checked against the current Collection schema before design).

## 5. Proposed data model (sketch, not an approved schema)

Principles from `AGENTS.md` and prior research: static game facts in versioned files, player data in the database, stable IDs, unknown never inferred, per-record evidence.

| Layer | Entity | Notes |
| --- | --- | --- |
| Static catalog (JSON, versioned) | `Grasta` definition | Stable local ID, name, category, tier, stat lines, effect text kept short or paraphrased, restrictions (weapon, personality, element, character), awakened/shared flags. Each equipped copy is a plan-local instance, not a catalog row |
| | `Ore` / modifier | Attached to an equipped Grasta instance, separate from the definition |
| | `Weapon`, `Armor`, `Badge` | Definition ID plus explicit variant only where the game makes variants selectable |
| | `SidekickEquipment` | Separate namespace, as already decided in prior research |
| | `Source` and evidence | Source key, URL, retrieved date, verification state (`verified`, `reported`, `unknown`) per record, per field where sources differ |
| | `CatalogRelease` | Reviewed-through game version, digest, additions and corrections, as `data/catalog-manifest.v1.json` already does for characters |
| Player data (existing database) | `Build` | Per character form in a team slot: weapon, armor, badges, Grasta instances (with ore), notes. All references are catalog IDs plus the catalog version they were made against |
| | Team, strategy, request, proposal | Existing models; a build is optional so old teams keep working |

The static catalog stays out of Neon. It ships as lazily loaded JSON per domain (Grasta, weapons, armor, badges), cached by Vercel, so nothing grows per user. Sizing is an estimate: the current character file is 249 KB for 332 forms including portrait provenance; a 910-row Grasta file with short fields should be of the same order, before compression. This needs measuring on real data.

Old teams must keep resolving: a saved build that names a Grasta no longer in the catalog renders as "unknown Grasta" with its stored name, never as an error (Prior policy for unresolved IDs).

## 6. Update strategy that stays maintainable

Builds on the operator-run, local, human-reviewed procedure already designed in `docs/game-data/integrity-hotfix-plan.md`, extended from characters to the new domains. Nothing runs on a schedule, in CI or on a server.

1. **Trigger:** an official WFS notice or a new game version, as the manifest already assumes. A cheap manual check, not a poller.
2. **Acquire, by permitted route only.** In order of preference: (a) a dated export from the wiki maintainers or Anaden Gear or AE Check under written terms; (b) if the maintainers allow it, a small fixed set of paged Cargo queries run by the owner with an honest user agent and a contact; (c) owner reads pages or the game client and enters or confirms records. No assistant-driven access to any source that forbids it.
3. **Normalize and validate** with the existing Zod-based catalog tooling: stable IDs, alias ledger, no removed IDs, no unknown-to-false conversions.
4. **Diff and review:** a change report (new, changed, conflicting) and a human sign-off, with the evidence recorded.
5. **Publish** a new versioned file through a normal PR; keep the previous version for rollback and old-ID resolution.

Protections already planned and to be reused: a missing source never deletes records; parse failures stop the run; re-running the same input changes nothing.

## 7. What can ship without waiting for permission

- **The build model and the sharing flow**, using a pilot catalog of a few dozen records that the owner verified in the game client, written by hand with their own wording. This proves the feature (attach a Grasta or weapon to a slot, share it, copy it, "can I build this?") and the data format.
- **Free-text equipment notes** on a slot as a stopgap, clearly marked as player-written.
- **Grasta and equipment pickers stay hidden** until the catalog reaches an agreed verified coverage per domain, so players do not see a half-empty list.

## 8. Roadmap (proposed; the owner approves order)

| Step | Scope | Needs |
| --- | --- | --- |
| R0 | Owner sends the maintainers message (expanded), reads the Altema and Seesaa terms and `robots.txt` in a normal browser, and checks the CC BY-SA statement and image terms on the wiki | Owner time only |
| R1 | Owner-verified mechanics sheet: slot rules by progression, VC and True VC, Manifest, True Manifest and Tempering (which forms, which effects), badge slots, Global versus JP | Owner client observations |
| R2 | Catalog schema for Grasta, weapons, armor, badges, plus evidence and release manifest; pilot data from R1 | Design review, no source dependency |
| R3 | `Build` model on teams and strategies, backward compatible, with the "can I build this?" comparison | R2 |
| R4 | Bulk import tooling and review report, built against the permitted route found in R0 | R0 answer |
| R5 | Full catalogs by domain, in order Grasta, weapons including manifest weapons, armor and badges, Sidekick gear | R4 |
| R6 | Optional personal inventory | Later |

No step creates a database migration before R2 is approved. Time estimates are not given because R0 depends on third parties.

## 9. Decisions and actions for the owner

1. **Send the maintainers' message now, and extend it** with the four requests made on 2026-12-16 and a question about the Grasta, Weapons and Armor Cargo tables, plus how they want to be credited. Decision D4.
2. **Confirm D6 stays in force:** I do not query the wiki or send agents there. D7: CC BY-SA licence route for any wiki-derived file, only after a positive answer.
3. **Read, in your own browser:** Altema terms and `robots.txt`; the Seesaa licence page; the wiki's copyright and image statement; Special:Version for Cargo.
4. **Ask AE Check's maintainer** (MIT code, public repository) for an ID crosswalk and, separately, whether any cleared data export exists. Optional; do not assume.
5. **Decide the asset policy for icons and portraits of Grastas and weapons.** The publisher's site policy grants no reuse and no fan-content licence was found; the default stays names and text without game images until permission exists (D3 already keeps current artwork with an open rights question).
6. **Choose the order** in section 8, and whether the pilot catalog (R2) should start now.

## 10. Not verified

- The EN wiki's licence text, image terms, API availability, Special:Version, and Cargo table shape beyond Prior notes: blocked to automated access and not read by me.
- Altema's terms, tables and counts.
- Seesaa's licence text and equipment tables (only a model-summarised fetch).
- Gacha.gg's breakdown by category and its data format.
- AECheck's batch logic, i18n files, PowerShell scripts and its deployed behaviour.
- All mechanics marked Unknown in section 4, in particular True VC, slot counts by progression, ores and Tempering.
- Whether the maintainers message has already been sent. The repository only holds the draft.
- Redistribution rights for any image or icon.
