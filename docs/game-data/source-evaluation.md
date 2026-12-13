# Game-data source evaluation

Research date: 2026-12-13, two passes. Labels (**Source**, **Code**, **Players**, **Inferred**, **Unverified**) are defined in `catalog-integrity-audit.md`.

## Sources accessed

| Source                                                                         | How                                                                                              | Result                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another Eden Wiki (EN), `anothereden.wiki`                                     | Owner's Chrome                                                                                   | Accessed. MediaWiki 1.43.9 with Cargo. First pass: rendered Characters table, a few pages. Second pass: Cargo API only (see the query log). Character and Sidekick pages were not opened in the second pass.                  |
| Another Eden game-info wiki (JP), `anothereden.game-info.wiki`                 | Research agent, plain HTTP requests                                                              | Accessed: front page, Stellar Awakening list, one character page, update log, Sidekick mechanics page, Sidekick list, Choco page. 11 requests. Its `robots.txt` has no AI-specific rule and does not disallow the pages read. |
| Anaden Yakata, `anaden-yakata.jp`                                              | Research agent                                                                                   | Rechecked once: still shows a maintenance notice and says updates are paused. Unusable.                                                                                                                                       |
| Official Global in-game notices, `news-ap.another-eden.games/asset/notice_v2/` | Research agent, plain HTTP                                                                       | Accessed: the English index and its 320 notices (ids 6 to 899, mostly 2023 onward). Notice pages carry no date; dates come from the matching Steam post. This is the server the Steam posts link to.                          |
| Steam announcements, app 1252600                                               | Research agent, the public Steam news API and RSS feed                                           | 176 announcements, 2021-03 to 2026-12-03.                                                                                                                                                                                     |
| Apple App Store                                                                | Research agent, public lookup API                                                                | Version and release date. Listing `https://apps.apple.com/us/app/another-eden/id1439565347`.                                                                                                                                  |
| Google Play listing                                                            | Research agent                                                                                   | Version and update date from the page HTML.                                                                                                                                                                                   |
| Official site, `en.another-eden.jp`                                            | Owner's Chrome (front page) and research agent (`/3.0/`, `/3.3/`, `/3.8/`, `/3.11.0/`, `/ffix/`) | No version log on the front page.                                                                                                                                                                                             |

## Sources not accessed

| Source                                                      | Blocker                                                                                                                                                                                                    |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reddit (FAQ, Guide flair, tracker threads, strategy guides) | The Chrome extension refuses reddit.com. Not retried in the second pass and not worked around. Community tools and player workflows remain **unresearched**.                                               |
| Altema, `altema.jp/anaden/`                                 | HTTP 403 for the research agent on both the front page and `robots.txt`. Not worked around. The first pass saw only its front page in Chrome. Stellar Awakening, Sidekick and licence pages: **not read**. |
| EN wiki character and Sidekick pages (second pass)          | Deliberately not opened; see the next section.                                                                                                                                                             |
| `anothereden.wiki` from any non-browser client              | Cloudflare bot check (HTTP 403). Not worked around.                                                                                                                                                        |
| Steam news web page                                         | JavaScript-only; the API and RSS feed were used instead.                                                                                                                                                   |
| Google Play "What's new" text                               | Not extracted from the page.                                                                                                                                                                               |
| Official X and Facebook accounts                            | Not attempted.                                                                                                                                                                                             |
| Older in-game notices                                       | The notice index holds mostly notices from 2023 onward.                                                                                                                                                    |

## The EN wiki's robots.txt: a finding that changes how it may be read

The first pass summarised `https://anothereden.wiki/robots.txt` as `ai-train=no, use=reference` with "several AI training crawlers disallowed". Reading the whole file on 2026-12-13 shows more (**Source**):

- For all agents: `Content-Signal: search=yes,ai-train=no,use=reference` and `Allow: /`.
- `Disallow: /` for a long list of named agents. The list contains training crawlers (GPTBot, ClaudeBot, CCBot, Google-Extended) **and assistants acting for a user**: `Claude-User`, `ChatGPT-User`, `Perplexity-User`, `Google-Agent`, `MistralAI-User`.
- For all agents: `Disallow: /index.php?`, `/Special:*`, `/w/Special:`. A further block copied from Wikipedia's file disallows `/w/` and `/api/`; on this wiki `/w/` is the article path, so read literally it disallows every article for crawlers. That is probably unintended, but it is what the file says.

What this means:

- The research for this document drove the owner's own Chrome, which identifies itself as an ordinary browser, so no named rule was technically matched and no check was bypassed. But the tool doing the reading was an AI assistant acting for a user, which is exactly what the `Claude-User` line addresses. The operator's stated preference is that such assistants stay out.
- The Cargo queries in the log below were made before the full file had been read. After reading it, no further wiki pages were requested. That is why the per-page checks (the six Stellar Awakening pages, the Vares page, the Sidekick and Iridian pages, the copyright page) are listed as remaining gaps instead of being done.
- Recommendation: until the maintainers answer, the remaining page checks should be done by the owner reading the pages personally, which takes a few minutes, and no assistant-driven reading or scripted query should be run against the wiki. `wiki-maintainers-message.md` now raises this point explicitly.
- This is an owner decision, recorded as D6 in `integrity-hotfix-plan.md`.

### Query log, second pass

Everything sent to the wiki on 2026-12-13 in the second pass, all from the owner's Chrome, same-origin, spaced about a second apart:

| #     | Request                                                                                                                                             | Rows returned             |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1     | `Special:CargoTables/Characters` (page)                                                                                                             | schema and the first rows |
| 2     | `Special:CargoTables` (page, twice)                                                                                                                 | table list                |
| 3–4   | `cargoquery` on `Characters`, 17 fields (no skills, no obtain text), `limit=200`, `offset=0` and `200`                                              | 200 + 195                 |
| 5     | `cargoquery` on `CharacterPersonality`, grouped by page                                                                                             | 392                       |
| 6–13  | `cargofields` for eight tables                                                                                                                      | schemas                   |
| 14–20 | `cargoquery` samples, `limit` 2 to 10, on `CharacterPersonality`, `CharacterClass`, `HeroSkills`, `Weapons`, `Armor`, `Grasta`, `SidekickEquipment` | 2 to 7 each               |
| 21    | `cargoquery` on `Sidekicks`, 13 fields                                                                                                              | 28                        |
| 22    | `action=query&prop=revisions\|info` for three titles                                                                                                | 3                         |
| 23    | `robots.txt` (three times)                                                                                                                          |                           |

The wiki rows were compared with the catalog inside the browser tab and then deleted from it. Only the difference report and the small samples below left the browser. No recurring or scheduled query exists.

## Publication of the research register (F51-01)

Commit `8485ce6` published two research files in this public repository and Draft PR: `docs/game-data/catalog-discrepancies.json` (normalised differences for 315 forms plus 59 unmatched source entries) and `docs/game-data/stellar-discrepancies.json` (the wiki's Stellar Awakening value for 179 forms, as form-ID lists).

Assessment (**Inferred**; a careful reading, not legal advice):

- Each value is a fact. Together they are a systematic extraction of several columns of the wiki's Cargo tables across most of the roster: Stellar Awakening for 179 forms, rarity ranges, elements, armor, Light/Shadow and per-form personality counts, plus attributes of 59 further entries. That is plausibly a **substantial part of the wiki's compilation**. Normalising the values to EdenForge's format does not by itself take the file outside whatever compilation or database right exists.
- The files named the wiki, CC BY-SA 4.0 and a licence link. They did not credit the contributors, did not say the files themselves were offered under CC BY-SA 4.0, and the repository has no licence statement for them. So the attribution and ShareAlike conditions were **not clearly met**.
- Separately, the material was obtained by an assistant-driven method that the wiki's `robots.txt` asks such agents not to use. A content licence does not cure that.
- Whether reuse at this scale is acceptable is therefore uncertain until the maintainers answer.

Action taken in this revision:

1. Both files are removed from the branch in a normal commit. They will not reach `main`.
2. Both are kept unchanged in the ignored local folder `research/game-data/` of the research worktree, as the private working register.
3. The published documents keep only conclusions, counts, methodology and citations, plus a handful of named examples.
4. Git history is not rewritten. The files remain readable in commit `8485ce6` and in the PR's history. For that history, this notice applies: _the two files in commit 8485ce6 contain data adapted from the Another Eden Wiki (https://anothereden.wiki/), © its contributors, licensed under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/). EdenForge changed it by normalising values and matching them to EdenForge form IDs. Those files are available under CC BY-SA 4.0._ This states the attribution and licence the material carries. It does not establish that every right or permission needed was held, and it does not claim that their publication was authorised.
5. Anything further, such as rewriting history or deleting the PR, would be a separate, destructive owner decision. It is not proposed here: removing a public commit does not retract copies already made.

The sample rows in "GD3" below are one short row per table, field values only, kept to document the schema. They are attributed here: _Sample rows from the Another Eden Wiki Cargo tables, © Another Eden Wiki contributors, CC BY-SA 4.0._ They are well short of a substantial part.

No further substantial source-derived data is to be published until D4, D6 and D7 are settled.

## Current Global version

**Global version 3.18.0, released 2026-12-03.** **Source**, official, three independent channels read on 2026-12-13:

- In-game notice 899: "The app must be updated to version 3.18.0." `https://news-ap.another-eden.games/asset/notice_v2/view/899?language=en`
- Steam announcement of 2026-12-03, "Ver 3.18.0 Symphony: SaGa of the Shrouded Spire", `https://store.steampowered.com/news/app/1252600/view/668383840418398259`. No later announcement exists.
- App Store lookup: version 3.18.0, released 2026-12-03. Google Play: version 3.18.0, page dated 2026-11-28 (the store build was uploaded before the in-game release date).

So the current Global version is 3.18.0. Four separate facts must not be merged (F51-03):

| Fact                              | Value                                                                                                                                                                                                                                                                  | Status                                               |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Current Global game version       | 3.18.0 (2026-12-03)                                                                                                                                                                                                                                                    | **Source**, official, three channels                 |
| Catalog review date               | `reviewDate` 2026-12-04 in the manifest                                                                                                                                                                                                                                | **Code**; a date work happened, not a coverage claim |
| Coverage actually verified        | 332 forms in the catalog. Stellar Awakening confirmed per form from official notices only for the forms listed with evidence in the manifest. At least 59 forms seen in a community source are missing, including the SaGa trio. Any total such as 385 is provisional. | Partial                                              |
| Field-level evidence and unknowns | Recorded per correction in the manifest; 173 Stellar values and most rarity, element and personality values are unverified                                                                                                                                             | Partial                                              |

`reviewedThrough: "3.18.0"` in the manifest names the game version the review looked at. It is **not** evidence that the catalog is complete or correct for 3.18.0. Global and Japan are on the same version number at the moment; that is an observation for this date, not a rule.

Japanese version, for comparison only (**Source**, `https://anothereden.game-info.wiki/`, front page last edited 2026-12-09): current Ver 3.18.0 dated 2026-12-03; upcoming 3.18.10 around 2026-12-17 and 3.18.20 around 2026-12-31. A Japanese version number is not proof of the Global version.

`data/catalog-manifest.v1.json` says `reviewedThrough: "3.18.0"` (**Code**).

## GD3. Structured access: Another Eden Wiki (EN)

The only source where structured access was confirmed. All **Source**, 2026-12-13.

| Item                 | Observed                                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Endpoint             | `https://anothereden.wiki/api.php` (also `rest.php`). Anonymous read worked from the browser.                                                                                                                                        |
| Query                | `?action=cargoquery&format=json&tables=…&fields=…&where=…&order_by=…&group_by=…&limit=…&offset=…`                                                                                                                                    |
| Schema               | `?action=cargofields&format=json&table=…`, and `Special:CargoTables/<table>`                                                                                                                                                         |
| Response shape       | `{"cargoquery":[{"title":{field: "value", …}}, …]}`. Every value is a string, including integers and booleans ("1"/"0"). Dates come with a companion `<field>__precision`.                                                           |
| Pagination           | `limit` and `offset`. Pages of 200 and one of 392 rows were returned. The maximum `limit` was not probed. Without `order_by` the order is not guaranteed, so paged reads must set it.                                                |
| Built-in fields      | `_pageName`, `_pageID`, `_ID` (row id) can be selected on any table.                                                                                                                                                                 |
| Aggregation          | `group_by` with `GROUP_CONCAT` worked.                                                                                                                                                                                               |
| Revision information | Cargo rows carry none. Page revisions are available separately: `?action=query&prop=revisions\|info&titles=…` returned `lastrevid`, the revision timestamp and `touched`. Example: page "Chiyo", page id 2240, last revision 297100. |
| Caching              | Responses are `cache-control: private, must-revalidate, max-age=0`; no `Last-Modified`.                                                                                                                                              |
| Rate limits          | None observed in about twenty calls; none documented. Unknown.                                                                                                                                                                       |
| Feeds                | Atom feed of recent changes advertised on pages.                                                                                                                                                                                     |
| Semantic MediaWiki   | Not installed.                                                                                                                                                                                                                       |
| Bot protection       | Cloudflare check for non-browser clients; `CrawlerProtection` extension installed; `robots.txt` as described above.                                                                                                                  |

44 Cargo tables are defined. Those relevant to EdenForge:

| Table                                               | Rows × columns              | Fields                                                                                                                                                                                                                                                  | Stable source key                                                                                                                                        | Coverage                                                                                  |
| --------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `Characters`                                        | 395 × 19                    | `Id`, `Name`, `SpoilerName`, `ReleaseDate`, `Element`, `AttackType`, `WeaponType`, `AccessoryType`, `StatBoostType`, `MinRarity`, `MaxRarity`, `Skills` (list), `Classes` (list), `Obtain`, `Style`, `IsAlter`, `IsAwaken`, `Unreleased`, `UpgradeType` | `_pageID` per form. `Id` is shared by the styles of a character, so it identifies the identity, not the form.                                            | Full roster including 3★ and 4★, six unreleased placeholders, releases through 2026-12-03 |
| `CharacterClass`                                    | 1,478 × 5                   | `Class`, `ClassJP`, `Rarity`, `Style`, `IsAlter`                                                                                                                                                                                                        | `_pageID` + `Rarity`                                                                                                                                     | One row per class per form                                                                |
| `CharacterPersonality`                              | 2,265 × 3                   | `Personality`, `UnlockCondition`, `PersonalityIndex`                                                                                                                                                                                                    | `_pageID` + `PersonalityIndex`                                                                                                                           | 392 pages; 111 distinct tags                                                              |
| `Personality`                                       | 110 × 2                     | not read                                                                                                                                                                                                                                                |                                                                                                                                                          | Tag list                                                                                  |
| `CharacterStats`, `CharacterMisc`, `CharacterRoles` | 395 × 24, 395 × 16, 423 × 1 | not read                                                                                                                                                                                                                                                |                                                                                                                                                          |                                                                                           |
| `Sidekicks`                                         | 28 × 17                     | `Id`, `Style`, `Name`, `Owner`, `Obtain`, `Rarity`, `MaxRarity`, `Skills` (list), six `Max…` stat fields, `Unreleased`, `ReleaseDate`, `ReleaseDateJP`                                                                                                  | `_pageID` per style. `Id` is shared by the two styles of a Sidekick.                                                                                     | 28 rows, all released                                                                     |
| `SidekickEquipment`                                 | 43 × 9                      | `Name`, `MinEquipment`, `MaxEquipment`, `Effect01`, `Effect05`, `Effect10`, `Obtain`, `Git`, `Unreleased`                                                                                                                                               | `_pageID`                                                                                                                                                |                                                                                           |
| `HeroSkills`                                        | 5,270 × 14                  | `Image`, `Name`, `Description`, `Element`, `SkillType`, `ActionType`, `SkillGroup`, `MPCost`, `UnlockCondition`, `Manifestation`, `Multiplier`, `CriticalMultiplier`, `Style`, `Unreleased`                                                             | `_pageID` (one page per skill). No game id.                                                                                                              | Descriptions are prose                                                                    |
| `Weapons`                                           | 1,160 × 15                  | `Id`, `Type`, `Name`, `Level`, `Atk`, `MAtk`, `Obtain`, `Git`, `Unreleased`, `SkillEnhance` (list), `MLevel`, `MDates`, `TLevel`, `TDates`, `mTrueUnreleased`                                                                                           | `Id` (9 digits) and `_pageID`                                                                                                                            |                                                                                           |
| `Armor`                                             | 388 × 8                     | `Type`, `Name`, `Level`, `Def`, `MDef`, `Obtain`, `Git`, `Unreleased`                                                                                                                                                                                   | `_pageID`. No game id.                                                                                                                                   |                                                                                           |
| `Grasta`                                            | 910 × 16                    | `Image`, `Name`, `Stat1`, `Value1`, `Stat2`, `Value2`, `Effect`, `Upgrade`, `Type`, `Obtain`, `Tier`, `Connection`, `Awakened`, `Personality`, `Shareable`, `Unreleased`                                                                                | None. Many rows live on one page (for example "Grasta Attack") and the same name repeats once per personality. A key would be name + personality + tier. |                                                                                           |
| Badges                                              | no table                    | No Cargo table is named for badges. They may be inside `InventoryItems` (2,402 rows) or exist only as pages. **Unverified.**                                                                                                                            |                                                                                                                                                          |                                                                                           |
| `Enemies`, `Encounters`                             | 3,418 × 25, 471 × 9         | not read                                                                                                                                                                                                                                                |                                                                                                                                                          | Boss data                                                                                 |

Sample responses, one row each, trimmed to the fields that matter (long text fields left out). © Another Eden Wiki contributors, CC BY-SA 4.0; see the attribution above.

```json
{"table":"Characters","row":{"_pageName":"Polka","Id":"101460231","Name":"Polka","Style":"1","IsAlter":"0","IsAwaken":"1","MinRarity":"5","MaxRarity":"5","WeaponType":"Sword","AccessoryType":"Bangle","StatBoostType":"Light","Element":"Fire","ReleaseDate":"2026-12-03","Unreleased":"0"}}
{"table":"CharacterClass","row":{"_pageName":"Chiyo","_pageID":"2240","Class":"Caster","ClassJP":"","Rarity":"2","Style":"1","IsAlter":"0"}}
{"table":"CharacterPersonality","row":{"_pageName":"Chiyo","_pageID":"2240","_ID":"34078","Personality":"Staff","UnlockCondition":"","PersonalityIndex":"2"}}
{"table":"Sidekicks","row":{"_pageName":"Tetra","_pageID":"30361","Id":"2000000001","Style":"1","Name":"Tetra","Owner":"Minalca","Rarity":"5","MaxRarity":"","Unreleased":"0","ReleaseDate":"2023-02-24","ReleaseDateJP":"2022-11-01"}}
{"table":"SidekickEquipment","row":{"_pageName":"Armored Claw","_pageID":"46384","Name":"Armored Claw","MinEquipment":"300","MaxEquipment":"1470","Unreleased":"0"}}
{"table":"HeroSkills","row":{"_pageName":"7 Nights of Pain","_pageID":"1920","Name":"7 Nights of Pain","Element":"Wind","SkillType":"Slash","SkillGroup":"Skill","MPCost":"49","Manifestation":"0","Multiplier":"160%","Unreleased":"0"}}
{"table":"Weapons","row":{"_pageName":"Abyss Cutting Beam","_pageID":"4376","Id":"211010501","Type":"Sword","Name":"Abyss Cutting Beam","Level":"60","Atk":"155","MAtk":"19","Unreleased":"0"}}
{"table":"Armor","row":{"_pageName":"Active Bracelet","_pageID":"5553","Type":"Bangle","Name":"Active Bracelet","Level":"60","Def":"175","MDef":"157","Unreleased":"0"}}
{"table":"Grasta","row":{"_pageName":"Grasta Attack","_pageID":"267","Name":"Almighty Power","Stat1":"PWR","Value1":"10","Stat2":"INT","Value2":"10","Type":"Attack","Tier":"3","Awakened":"0","Personality":"Miglance Palace","Shareable":"1","Unreleased":"0"}}
```

Things a consumer must handle (**Source** unless marked):

- List fields are not uniformly delimited: `Element` appears as "Fire,Water", "None, Fire" and "Fire, Water, Thunder".
- Vocabulary is not fully normalised: `AttackType` has both "Piercing" (87 rows) and "Pierce" (1).
- Page names are not always the display name: page "Nopaew" has `Name` "Poporo".
- One EdenForge form can correspond to several rows (Strawboy), and names can differ (`necoco-ac` and "Nekoko").
- `ReleaseDate` in `Characters` has no Japan counterpart column; `Sidekicks` has both. Which region `Characters.ReleaseDate` refers to is **Inferred** to be Global from the 2026-12-03 rows, not confirmed for older rows.
- Cargo data is whatever the page's template last stored; a table can lag a page edit until the data is recreated. **Inferred** from how Cargo works; not observed.

The other sources were not checked for structured access. The Japanese wiki is hand-edited pages in EUC-JP with no API seen.

The operator-run pipeline built on this is designed in `integrity-hotfix-plan.md`, section 4.

## Licensing

### Another Eden Wiki (EN): what CC BY-SA 4.0 covers

Observed (**Source**, first pass): the footer says content is available under Creative Commons Attribution-ShareAlike "unless otherwise noted", linking to CC BY-SA 4.0. The site calls itself unofficial. Its General disclaimer page is empty and no separate terms-of-use or data-reuse page was found. The wiki's copyright page was not read. **Unverified** what "otherwise noted" covers.

The analysis below is a careful reading of the licence, not legal advice. Label for the whole table: **Inferred**.

| Material                                                                                                   | Covered by the wiki's CC BY-SA 4.0?                                                                                                                                                          | Consequence for EdenForge                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Individual game facts (a form exists, its rarity range, its weapon type, whether it has Stellar Awakening) | Facts are not copyrightable, so the licence has nothing to attach to.                                                                                                                        | Recording a fact in EdenForge's own words and structure, with a source link, creates no licence obligation. Attribution is still owed as a matter of honesty. |
| Text written by wiki editors (guides, descriptions, explanations, obtain instructions)                     | Yes.                                                                                                                                                                                         | Copying or adapting it requires attribution and ShareAlike. EdenForge copies none.                                                                            |
| Skill, class and item names; skill descriptions                                                            | These originate in the game. Editors transcribing them does not make them the wiki's to license.                                                                                             | Names are used as facts. Descriptions are the game's prose and should not be copied in bulk whatever the wiki's licence says.                                 |
| The structured tables as a compilation (selection, arrangement, field design, normalisation)               | Yes, to the extent that the compilation is protectable; CC BY-SA 4.0 also licenses database rights where those exist (the EU). The wiki's contributors, not WFS, hold whatever right exists. | Copying a table wholesale or a substantial part of it makes EdenForge's file an adaptation: attribution and ShareAlike apply to that file.                    |
| Game artwork, icons, screenshots hosted on the wiki                                                        | No. They belong to the game's rights holder. A wiki cannot license what it does not own; this is the "unless otherwise noted" case.                                                          | The wiki's licence gives EdenForge no right to any image. See `artwork-and-ux-audit.md`.                                                                      |
| Embedded third-party material (videos, tier lists credited to named authors, music)                        | No, unless that author licensed it so.                                                                                                                                                       | Do not use.                                                                                                                                                   |
| The wiki's software, templates and CSS                                                                     | Separate licences.                                                                                                                                                                           | Not relevant.                                                                                                                                                 |

Not granted by any Creative Commons licence: trademark rights in "Another Eden", and any endorsement. Attribution must not suggest the wiki or WFS endorses EdenForge.

### How ShareAlike would apply to a derived catalog file

- ShareAlike binds **adapted material**, not everything distributed next to it. A catalog JSON file that adapts the wiki's tables must itself be offered under CC BY-SA 4.0 (or a compatible licence), with attribution, a licence link and an indication that changes were made.
- EdenForge's application code only reads that file. Under the licence's own terms a program that consumes a separately identified data file is a collection, not an adaptation, so the software's licence is unaffected, provided the file is kept separate and clearly labelled. Practical form: a `LICENSE` note beside `public/data/` stating that the catalog data is CC BY-SA 4.0, attributed to the Another Eden Wiki contributors, with a link, the retrieval date and "modified by EdenForge"; the rest of the repository keeps its own licence.
- CC BY-SA 4.0 is one-way compatible with GPLv3 only. It cannot be relicensed under MIT or folded into "all rights reserved".
- Player data (collections, teams) is not derived from the wiki and is untouched.
- Two routes are therefore open, and they can be mixed per field:
  1. **Independent facts** (what this audit did): verify each fact, write EdenForge's own value, cite the source. No ShareAlike. Slower, and only honest if the catalog really is not a copy of the tables.
  2. **Licensed derivative**: import table content through the pipeline and publish the catalog file under CC BY-SA 4.0. Faster and clean, at the price of the catalog being open under ShareAlike, which suits a free fan project.
- Recommendation: route 2 for the catalog file, stated openly, **if** the maintainers agree to the access method. It matches what will actually happen once more than a handful of fields come from the wiki, and it removes the argument about where "facts" end and "the compilation" begins. Owner decision D7.
- Separate from copyright: the `robots.txt` signals above are the operator's access terms. A licence to reuse content is not permission to fetch it with any tool.

### Japanese sources

| Source                     | Finding                                                                                                                                                                                                                                                                                                                    | Label      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| anothereden.game-info.wiki | Site footer on every page: article text may be reused non-commercially with the source cited; articles are under CC BY-NC-SA 4.0; images belong to their rights holders and must not be modified or redistributed; fan-run and unaffiliated. Host terms at `https://kiyaku.seesaa.net/article/5425167.html` were not read. | Source     |
| Altema                     | Terms not read (blocked). Assume all rights reserved.                                                                                                                                                                                                                                                                      | Unverified |
| Anaden Yakata              | In maintenance.                                                                                                                                                                                                                                                                                                            | Unverified |

The NonCommercial term on the Japanese wiki is one more reason to use it only to corroborate, never as a data source: EdenForge would have to stay non-commercial for ever to reuse its content.

### Sources and Credits page

A draft is in `sources-and-credits-proposal.md`.

## Source hierarchy

1. Official Global notices and the Global client for releases and exact English names.
2. Another Eden Wiki (EN) for comprehensive roster coverage, cross-checked against (1) for anything new.
3. Japanese sources to corroborate mechanics and timing, never for English names and never as a data source.
4. Unresolved when sources disagree or are silent.

An assistant's memory or a plausible-sounding name is never evidence.
