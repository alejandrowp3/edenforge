# Catalog integrity audit: roster, Stellar Awakening, Sidekicks

Audit date: 2026-12-13 (two passes), against `origin/main` at `872cf04`. Catalog: `public/data/characters.v1.json`, version `sha256-c0d4a8b417ffcae6`.

This is research in progress. It is not a completed audit; see "Remaining gaps" in `integrity-hotfix-plan.md`.

## Evidence labels

Every finding carries one of these:

| Label          | Meaning                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------- |
| **Source**     | Confirmed by direct source evidence: a page or data row that was actually read, cited by URL |
| **Code**       | Confirmed by code inspection in this repository                                              |
| **Players**    | Reported by players, not independently checked                                               |
| **Inferred**   | A conclusion drawn from evidence, not stated by any source                                   |
| **Unverified** | Not yet verified                                                                             |

"Source" for the Another Eden Wiki means "the wiki says so". The wiki is a community project. Nothing in this document was checked in the Global client.

## Reference used

The Another Eden Wiki (EN), `https://anothereden.wiki/`, CC BY-SA 4.0. In the second pass its Cargo tables `Characters`, `CharacterPersonality`, `CharacterClass` and `Sidekicks` were read through `api.php?action=cargoquery` in the owner's Chrome and compared with the catalog inside the browser tab. The per-form differences were saved to a register that is now kept locally and not published (see `source-evaluation.md`, "Publication of the research register"). Query count and method are in `source-evaluation.md`.

Wiki pages for individual characters and Sidekicks were **not** opened in the second pass. The reason (the wiki's `robots.txt`) is explained in `source-evaluation.md`. Where this document says "own row", it means the Cargo row stored by that form's wiki page, not the rendered page.

## What the catalog contains (Code)

- 332 forms across 217 identities: NS 174, AS 104, AC (Alter) 25, AC AS 11, ES 18.
- No class names, release dates, release versions or per-field sources. Provenance is 24 catalog-level URLs.
- `version` is a content hash, not a game version. `scope` is `"demo"`.
- Stellar Awakening: 153 forms `true`, 0 `false`, 179 absent.
- Missing optional fields: rarity (4 forms), armor (6), Light/Shadow (5), portraits (7).

Coverage the catalog can legitimately claim today: **5★-capable forms through the 2026-12-03 release, with the gaps listed below.** It cannot claim the full roster.

## GD1. How the source models a character

All rows below are **Source** (Cargo table `Characters`, 395 rows, read 2026-12-13) unless marked.

| Concept                   | How the wiki records it                                                                                                                                                             | Evidence                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Identity                  | `Id`, a 9-digit string. All styles of one character share it. 260 distinct values: 144 with one row, 97 with two, 19 with three.                                                    | Chiyo and Chiyo (Another Style) share one `Id`; Necoco NS, AS and ES share one  |
| Playable form             | One wiki page and one row per form. The page name is the stable handle: `Chiyo`, `Chiyo (Another Style)`, `Necoco (Extra Style)`, `Akane (Alter)`, `Hozuki (Alter) (Another Style)` | 395 rows                                                                        |
| Style                     | `Style` integer: 1 = Normal, 2 = Another Style, 3 = Extra Style                                                                                                                     | 262 / 115 / 18 rows                                                             |
| Alter                     | `IsAlter` boolean. An Alter has **its own `Id`**, different from the original character                                                                                             | Laclair and Laclair (Alter) have different `Id` values                          |
| Rarity                    | `MinRarity` and `MaxRarity`, per form                                                                                                                                               | 5~5: 187, 4~5: 126, 3~5: 17, 2~5: 4, 3~4: 28, 2~4: 3, 4~4: 1, 3~3: 29           |
| Class                     | `Classes` list on the form, and one row per class in `CharacterClass` with the rank that unlocks it                                                                                 | Chiyo: ranks 2, 3, 4. Chiyo (Another Style): the same three plus a rank-5 class |
| Stellar Awakening         | `IsAwaken` boolean, per form                                                                                                                                                        | See below                                                                       |
| Light/Shadow              | `StatBoostType`                                                                                                                                                                     | Light 227, Shadow 162, empty 6                                                  |
| Weapon, armor             | `WeaponType`, `AccessoryType`                                                                                                                                                       |                                                                                 |
| Element                   | `Element`, a list. "None" (non-elemental) is listed next to an element for some forms                                                                                               | "None, Fire" on Aldo                                                            |
| Personalities             | One row each in `CharacterPersonality`, keyed by the form's page                                                                                                                    | 2,265 rows, 111 distinct tags                                                   |
| Display title             | `SpoilerName`, on 38 rows                                                                                                                                                           | See "Names" below                                                               |
| Release                   | `ReleaseDate`; `Unreleased` boolean                                                                                                                                                 | Six rows are `Unreleased` with the placeholder date 2000-01-01                  |
| Cosmetic or role variants | Separate pages with their own `Id`                                                                                                                                                  | Strawboy has five rows: Blunt, Healer, Magic, Pierce, Slash                     |

`UpgradeType` is an integer whose meaning was not established. **Unverified.**

### Mapping to EdenForge (Inferred from the rows above and Code)

EdenForge's model matches the wiki's: a form corresponds to a wiki page. All 332 EdenForge forms matched a wiki row, and no EdenForge identity mixes non-Alter rows with different wiki `Id` values. Two explicit bindings were needed:

| EdenForge form | Wiki page                 | Note                                                                                                                                                                                                                                                              |
| -------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `necoco-ac`    | `Nekoko`                  | The wiki names this Alter "Nekoko" (title "Noble Specturr"), with its own `Id`. EdenForge names it "Necoco". The only name difference found. Which spelling the Global client shows is **Unverified**.                                                            |
| `strawboy`     | five `Strawboy (…)` pages | EdenForge has one form; the wiki has five with different attack types and classes. Whether a player owns one Strawboy or several is **Unverified**. EdenForge's five-element list for this form does not match any of the five rows, which all say non-elemental. |

EdenForge treats an Alter as a form of the original identity (`laclair-ac` under `laclair`). The wiki gives the Alter a separate `Id`. This is a modelling difference, not a data error, and changing it would break stored references. Keep it.

### Names and the "Azure Retainer" question

- Exact English names: 331 of 332 equal the wiki name. The exception is `necoco-ac` above. **Source.**
- `vares`: the wiki page is "Vares", its `Name` is "Vares" and its `SpoilerName` is "Azure Retainer". EdenForge has name "Vares" and alias "Azure Retainer". The two agree. **Source.**
- The first audit reported `vares` as the one unmatched form. That was an artifact of matching against the rendered table, which shows the title. It is withdrawn.
- "Azure Retainer" is not a class: the wiki's class list for Vares has four other names. The first audit's guess that it was "a class name recorded as an alias" is withdrawn. **Source.**
- What `SpoilerName` means is **Inferred**: for the 36 Alter forms it holds the title shown in place of the character's name (for example "Blooming Blade"), and EdenForge's 36 Alter aliases equal it. Vares follows the same pattern. One row is the other way round: the page "Nopaew" has `Name` "Poporo" and `SpoilerName` "Nopaew". So the field is "the other name", and which one is the spoiler has to be read per page.
- For 11 Alter Another Style forms the wiki field carries "(Another Style)" after the same title. That is formatting, not a difference.
- Official Global text uses only "Azure Retainer": the Steam post of 2025-09-04 ("Ver 3.12.60 Ally Encounter: Azure Retainer", `https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1809869180018576`, the URL the Steam news API gives for it) and in-game notices 668, 676 and 849 (`https://news-ap.another-eden.games/asset/notice_v2/view/668?language=en`). "Vares" does not occur in any of 176 Steam announcements or 320 in-game notices read on 2026-12-13. **Source.**
- Conclusion (**Inferred** from the two points above): "Azure Retainer" is the name Global players see; "Vares" is the wiki's spoiler name. EdenForge has them the other way round, which both reveals the spoiler name and makes the companion hard to find for a player who only knows the game's name. Recommendation for the reviewed catalog update: display "Azure Retainer", keep "Vares" as a searchable alias, keep the id `vares`. Whether the in-game roster ever switches to "Vares" later in the story is **Unverified**.

### The low-rarity forms missing from EdenForge

59 wiki rows have no EdenForge form. **Source** for the rows; the grouping is **Inferred**.

| Group                                             | Count | Forms                                                                                                                                                        | What they are                                                                                                                                                        |
| ------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unreleased placeholders                           | 6     | Caromina, Kekelle, Miriam, Misner, Moyna, Rajah                                                                                                              | `Unreleased` = yes, date 2000-01-01, no element, no classes. Three of them share one `Id`. Do not add. (The first audit counted four; Misner and Rajah were missed.) |
| Normal Style of an identity EdenForge already has | 18    | Chiyo, Foran, Komachi, Krervo, Lele, Lingli, Lovinia, Nikeh, Otoha, Parisa, Pom, Raven, Rufus, Ruina, Saki, Sheila, Soira, Zilva                             | The wiki has two rows with one `Id`: Style 1 at 3~4★ (2~4★ for Saki and Sheila) and Style 2 at 5★. EdenForge has only the Style 2 row, as `<name>-as`.               |
| Low-rarity characters with no EdenForge identity  | 12    | Breeno, Cyuca, Denny, Good Macky, Miranda, Myron, Nero, Nomar, Poporo (page "Nopaew"), Samora, Yazuki, Yio                                                   | One row each, 3~4★ (Good Macky 4★ only, Poporo 2~4★). No Another Style row.                                                                                          |
| 3★-only characters                                | 23    | Asia, Ctos, Een, Emms, Esta, Kilqia, Koot, Menesia, Natore, Naylia, Nixa, Noome, Oor, Pasia, Rodeia, Saithe, Sauria, Tayme, Tohme, Toole, Urania, Uuo, Yssis | One row each, 3★ only.                                                                                                                                               |

So the 53 released entries are 18 + 12 + 23.

**Decision on "Chiyo 3~4★" versus `chiyo-as`: they are one identity with two styles. The missing entry is an independent playable form (the Normal Style), not a rarity state of `chiyo-as`.**

Evidence:

1. Same `Id` on both rows, different `Style` (1 and 2). **Source.**
2. Separate release dates: Chiyo 2019-05-08, Chiyo (Another Style) 2021-10-18. **Source.**
3. Separate class lists: the Normal Style stops at a rank-4 class; the Another Style has the same three classes plus its own rank-5 class. **Source** (`CharacterClass`).
4. The same shape holds for all 18. **Source.**
5. That is how EdenForge already models every other character with an Another Style (`aldo` and `aldo-as`). **Code.**

Consequence: `chiyo-as` stays as it is (5★, Another Style). The correct addition is a new form `chiyo`, style NS, rarities `[3, 4]`, under the existing identity `chiyo`. No ID changes and nothing stored is touched.

Still **Unverified**: how the Global client presents a companion who owns only the Normal Style at 4★, and whether a player can hold the Another Style without the Normal Style. Neither changes the modelling.

The other 35 (12 + 23) are new identities with a single Normal Style form.

## Comparison with the wiki, field by field

Reproduced on 2026-12-13. The per-form register is kept locally and is no longer published; see "Publication of the research register" in `source-evaluation.md`. All counts are **Source** against the wiki rows. 315 of 332 forms differ in at least one field; most of that is personalities and unrecorded Stellar Awakening.

| Field             | Forms that differ        | Detail                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name              | 1                        | `necoco-ac`                                                                                                                                                                                                                                                                                          |
| Style             | 0                        |                                                                                                                                                                                                                                                                                                      |
| Weapon            | 0                        |                                                                                                                                                                                                                                                                                                      |
| Rarity            | 56, plus 4 with no value | 55 forms record `[5]` where the wiki gives a range: 45 are 4~5★, 6 are 3~5★ (`aldo`, `amy`, `cyrus`, `feinne`, `helena`, `riica`), 4 are 2~5★ (`deirdre`, `gariyu`, `jade`, `sophia`). `bria` has `[3, 5]` against 3~5★. No value: `asellus`, `gustave`, `polka` (5★) and `rasz` (4~5★).             |
| Element           | 25                       | In 19 the wiki adds "none" next to the element EdenForge has. Six differ in substance: `aisha` (wiki adds water), `lovinia-as` (adds fire), `nona-as` (adds shade), `garnet` (EdenForge thunder, wiki non-elemental), `steiner` (EdenForge none, thunder and shade; wiki non-elemental), `strawboy`. |
| Armor             | 6 missing                | `erina`, `mazrika-as`, `asellus`, `gustave`, `polka`, `rasz`                                                                                                                                                                                                                                         |
| Light/Shadow      | 5 missing                | `erina`, `mazrika-as`, `asellus`, `gustave`, `polka`                                                                                                                                                                                                                                                 |
| Personalities     | 285                      | EdenForge never lists a personality the wiki lacks. Every difference is a tag missing from EdenForge: 840 missing against 944 recorded. 85 forms have an empty list. Only 47 forms match exactly. No spelling differences among the tags EdenForge has.                                              |
| Stellar Awakening | 179 with no value        | Same result as the first pass; see below                                                                                                                                                                                                                                                             |
| Class names       | not comparable           | The catalog has no class field                                                                                                                                                                                                                                                                       |

Notes:

- Rarity: the first audit reported 59 plus 4 from a list it did not save. The reproduced count is 56 plus 4. The three-form gap cannot be explained without the old list; the local register is now the reference.
- Elements: whether EdenForge should record "none" next to an element is a modelling decision. The six substantive differences need a page-level check before any change. **Unverified** beyond the Cargo row.
- Personalities: the most-missing tags are both gameplay tags (Staff on 27 forms, Fire 22, Water 20) and group tags EdenForge does not have at all (for example "Land of Mi", "Lost Laboratory", "Clergy", "Fairy"). EdenForge uses 52 distinct tags; the wiki uses 111. The register records counts per form, not the tag names.
- Impact: the "Catalog" rank shown to players is wrong for 56 forms, and any feature that filters by personality or element is unreliable today. Widening `rarities` and adding personalities do not invalidate stored player data.

## Stellar Awakening (P0)

### Finding (Source, reproduced)

| EdenForge | Wiki `IsAwaken` | Forms                                                                   |
| --------- | --------------- | ----------------------------------------------------------------------- |
| `true`    | yes             | 153                                                                     |
| `true`    | no              | **0**                                                                   |
| absent    | yes             | **6**: `laclair`, `zeviro`, `mazrika-as`, `asellus`, `gustave`, `polka` |
| absent    | no              | **173**                                                                 |

The second pass returned exactly the same two lists as the first. Every eligibility the catalog asserts agrees with the wiki. The defect is that the app treats "absent" as recordable, and per the wiki 173 of those 179 forms have no Stellar Awakening.

### The six forms, per exact form

"Own row" is the Cargo row stored by the wiki page of that exact form. Other styles are listed only to show that the value is not being carried across styles. The Japanese column corroborates timing for the Japanese version only.

| EdenForge form | Wiki page and own row                                                                       | Other styles of the identity (wiki)                         | Japanese wiki, exact style                                                                                        | Official Global notice                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `laclair`      | `https://anothereden.wiki/w/Laclair`: yes. Style 1, 4~5★                                    | Another Style: no. Alter: yes (already `true` in EdenForge) | Normal Style listed, Ver 3.17.50, 2026-10-22, on the awakening list, the character page and the update log        | Notice 874, Ver 3.17.50, 2026-10-22: "Stellar Awakening Characters: Laclair (Minstrel)". Official notices name the Normal Style "Laclair (Minstrel)" (notices 128, 337) and the Another Style "Laclair Another Style (Blanc Meneur)" (notice 204), so the notice names this exact form. The Weapon Tempering line in the same notice is separate and is not the evidence. `https://news-ap.another-eden.games/asset/notice_v2/view/874?language=en` |
| `zeviro`       | `https://anothereden.wiki/w/Zeviro`: yes. Style 1, 4~5★                                     | Another Style: no                                           | Normal Style listed, Ver 3.17.70, 2026-11-19, on the list and the update log                                      | Notice 891, Ver 3.17.70, 2026-11-19: "Stellar Awakening Characters: Zeviro (Demon Reaper)". Official notices name the Normal Style "Zeviro (Demon Reaper)" (notice 195) and the Another Style "Zeviro Another Style (Soul Keeper)" (notice 305), so this is the Normal Style. Weapon Tempering in the same notice is separate. `https://news-ap.another-eden.games/asset/notice_v2/view/891?language=en`                                            |
| `mazrika-as`   | `https://anothereden.wiki/w/Mazrika_(Another_Style)`: yes. Style 2, 5★, released 2026-11-19 | Normal Style: yes (already `true`)                          | Another Style listed as its own row, Ver 3.17.70, 2026-11-19; the Normal Style is a separate row dated 2024-05-23 | Notice 891 lists "Mazrika AS" as a new encounter character, and her skill breakdown includes skills that become available "upon Stellar Awakening and unlocking the Stellar Board". Notice 899 names the form "Mazrika Another Style (Sariel)". No explicit "released with Stellar Awakening" sentence. `https://news-ap.another-eden.games/asset/notice_v2/view/891?language=en`                                                                   |
| `asellus`      | `https://anothereden.wiki/w/Asellus`: yes. Style 1, 5★, released 2026-12-03                 | none                                                        | Not on the list, which was last edited 2026-12-02, before the release                                             | Playable: confirmed by official sources (see below). Stellar Awakening: **not found** in any official source.                                                                                                                                                                                                                                                                                                                                       |
| `gustave`      | `https://anothereden.wiki/w/Gustave`: yes. Style 1, 5★, released 2026-12-03                 | none                                                        | Not on the list (same reason)                                                                                     | Playable: confirmed by official sources (see below). Stellar Awakening: **not found** in any official source.                                                                                                                                                                                                                                                                                                                                       |
| `polka`        | `https://anothereden.wiki/w/Polka`: yes. Style 1, 5★, released 2026-12-03                   | none                                                        | Not on the list (same reason)                                                                                     | Playable: confirmed by official sources (see below). Stellar Awakening: **not found** in any official source.                                                                                                                                                                                                                                                                                                                                       |

Japanese pages (anothereden.game-info.wiki, read 2026-12-13): awakening list `https://anothereden.game-info.wiki/d/%c0%b1%c6%b3%b3%d0%c0%c3%a5%ad%a5%e3%a5%e9%b0%ec%cd%f7`, Laclair `https://anothereden.game-info.wiki/d/%a5%e9%a5%af%a5%ec%a5%a2`, update log `https://anothereden.game-info.wiki/d/%a5%a2%a5%c3%a5%d7%a5%c7%a1%bc%a5%c8%a4%ce%b5%ad%cf%bf`.

Status:

- All six: the wiki value is **Source** (own Cargo row, 2026-12-13). The rendered pages were not opened in the second pass.
- `laclair`, `zeviro`, `mazrika-as`: corroborated per exact style by the Japanese wiki (**Source**, Japanese version).
- `asellus`, `gustave`, `polka`: one community source only. The Japanese wiki has no entry yet.
- `laclair`, `zeviro`: confirmed per exact form by an official Global notice (**Source**, official). Ready for `stellar: true`, applied in the separate GD1-A Draft PR.
- `mazrika-as`: official notice implies it (Stellar skills listed for the new form) without stating it in one sentence. Wiki and Japanese wiki agree. Treat as confirmed with evidence type `community` plus the official notice as supporting.
- `asellus`, `gustave`, `polka`: **playable on Global, confirmed by official sources. Stellar Awakening is not confirmed by any official source.**
  - The publisher's 3.18.0 press release (`https://www.gamespress.com/ja-JP/Another-Eden-The-Cat-Beyond-Time-and-Space-Releases-Version-3180-on-De`, 2026-12-03) lists them under "Playable Characters" and says they join the party when the player progresses through their quests. **Source**, official.
  - The official crossover site `https://en.another-eden.jp/SaGa/` introduces all three with voice casts, and the Google Play crossover event (`https://play.google.com/store/apps/eventdetails/4830661808464917399`) says progressing through the quests makes them join the party. **Source**, official. The independent reviewer found these; they were re-read on 2026-12-13.
  - The first version of this section treated their absence from the notice's "Encounter Characters" line as grounds for doubt. That was wrong: they join through the Symphony quests, not through Encounters. Absence from an Encounter announcement is not evidence that a character is not playable.
  - Not established: their exact characteristics on Global (rarity, element, weapon, armor, Light/Shadow) and Stellar Awakening. The press release's "New Stellar Awakenings" section names only Lovely. Keep `stellar` absent; do not set it to true or false from these sources.
  - Per notice 822, unobtained characters of an ended Symphony stop being available, so these three are probably time-limited for new players. **Inferred**; the SaGa Symphony's end date was not read.
- The official 3.18.0 notice also lists "Stellar Awakening Characters: Lovely (Lovely Chef)". EdenForge already has `lovely` as `true`, which agrees.

Also: `rasz` (released 2026-12-03, 4~5★) has `IsAwaken` = yes in its own row and is already `true` in EdenForge.

Eligibility really is per form: Laclair and Zeviro have it on the Normal Style and not on the Another Style, while Mazrika has it on both. **Source.**

### How the app behaves today (Code)

- The toggle is enabled on all 179 absent forms (`src/components/codex/forms.tsx`, `src/features/collection/detail.tsx`). `planEdit` kind `awaken` never reads the catalog (`src/features/collection/edits.ts:41-46`).
- Import, guest links, hosted shares, the cloud API and strategy-request snapshots accept `stellar: true` on any form ID. Nothing validates against eligibility.
- Statistics already separate the cases: "x / 153 verified" plus "+N on unconfirmed forms".
- The `false` branch exists in the UI ("No SA", disabled control, still operable if the player already has a record) but the catalog never reaches it.

### Recommended model

Keep the tri-state. Populate it.

| State                | Catalog          | Collection display     | Can record new? |
| -------------------- | ---------------- | ---------------------- | --------------- |
| Confirmed eligible   | `stellar: true`  | Normal toggle          | Yes             |
| Confirmed ineligible | `stellar: false` | "No Stellar Awakening" | No              |
| Not yet verified     | absent           | "Not verified yet"     | No              |

Existing records on ineligible or unverified forms: keep the stored value, show it as "Recorded by you, not confirmed by the catalog", let the player clear it, and keep it out of the verified count. Never delete or rewrite it.

The hotfix that stops new records on absent forms is tracked separately (Draft PR 49). The catalog update that sets the values is described in `integrity-hotfix-plan.md`.

Unknown must stay a real state afterwards: a newly released form enters as absent until someone checks it.

## GD2. Sidekicks

EdenForge ships 20 entries in `data/sidekicks.candidates.v1.json` (**Code**). The wiki's `Sidekicks` table has 28 rows, all with `Unreleased` = no (**Source**, read 2026-12-13). 28 = 20, minus the single `iridian`, plus three Iridian rows, plus six entries EdenForge lacks.

### How the wiki models a Sidekick (Source)

| Concept  | Field                                                          | Evidence                                                                                                    |
| -------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Identity | `Id`, shared by the styles of one Sidekick                     | Tetra and Tetra (Another Style) share one `Id`; so do Gunce, Kumos and Pyggie with their Another Style rows |
| Style    | `Style`: 1 or 2                                                | Four Sidekicks have a Style 2 row                                                                           |
| Owner    | `Owner`: a character form, or empty                            | Tetra: Minalca. Tetra (Another Style): Minalca (Another Style). Empty for nine rows                         |
| Rarity   | `Rarity` and, for those that can be upgraded, `MaxRarity`      | Laika 3 to 5, Thysía 3 to 5, Pisce 3 to 4, the Iridian rows 4 to 5                                          |
| Release  | `ReleaseDate` (Global) and `ReleaseDateJP` in separate columns | Tetra: Global 2023-02-24, Japan 2022-11-01                                                                  |
| Skills   | `Skills` list                                                  | 5★ rows list four skills, 4★ rows two, 3★-only rows one                                                     |

### Reconciliation of the 20 EdenForge entries

| EdenForge                                                                                  | Wiki                                                      | Finding                                                                                                                                                                                                                                                                                             | Label                        |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `gunce`, `gunce-as`, `kumos`, `kumos-as`, `pyggie`, `pyggie-as`, `tetra`, `tetra-as`       | Same eight rows                                           | Each pair is one identity with two styles. Each style names a different owner form (the matching style of the owner).                                                                                                                                                                               | Source                       |
| `hyuga`, `jilya`, `korobo`, `labor-laika`, `laika`, `limil`, `minimander`, `moke`, `mordy` | Same nine rows                                            | Present on both sides. Rarities per the wiki: Jilya, Korobo, Labor Laika, Limil, Moke 5★; Hyuga, Mordy 4★; Minimander 3★; Laika 3★ to 5★. EdenForge records no rarity.                                                                                                                              | Source                       |
| `ukelele`, displayed "Lord Ukelele"                                                        | `Lord Ukulele`                                            | The wiki spells it "Lord Ukulele". No official Global text naming this Sidekick was found. Fix the display name; keep the id `ukelele`.                                                                                                                                                             | Source for the wiki spelling |
| `iridian` (one entry)                                                                      | `Iridian (Attack)`, `Iridian (Defense)`, `Iridian (Heal)` | Three rows, each with **its own `Id`**, all Style 1, all owned by Wryz, all 4★ to 5★, all released 2024-01-26. Three of the four skills differ between them. The obtain text says the first form comes from a story chapter and points to a "Skydragon Stones" section "for obtaining other forms". | Source                       |
| `choco`, marked "historical", recruitability "ended"                                       | `Choco`                                                   | Listed as released on 2026-06-18, 5★, obtained from "Memories of Another Sky Finale". Not flagged unreleased. See "Choco" below.                                                                                                                                                                    | Source for the wiki row      |
| (absent)                                                                                   | Pisce                                                     | 3★ to 4★, no owner, Global 2023-07-25                                                                                                                                                                                                                                                               | Source                       |
| (absent)                                                                                   | Thysía                                                    | 3★ to 5★, no owner, 2024-06-06                                                                                                                                                                                                                                                                      | Source                       |
| (absent)                                                                                   | Hazama                                                    | 5★, owner Id, 2024-12-05                                                                                                                                                                                                                                                                            | Source                       |
| (absent)                                                                                   | Kuramaru                                                  | 4★, owner Senya (Another Style), 2025-03-19                                                                                                                                                                                                                                                         | Source                       |
| (absent)                                                                                   | Mare                                                      | 5★, owner Mighty (Alter), 2026-03-19                                                                                                                                                                                                                                                                | Source                       |
| (absent)                                                                                   | Hameow                                                    | 4★, no owner, 2026-04-23                                                                                                                                                                                                                                                                            | Source                       |

All six missing entries carry a Global release date in the wiki, so they are not Japan-only leads. The Japanese wiki's list (`https://anothereden.game-info.wiki/d/%a5%d0%a5%c7%a5%a3%b0%ec%cd%f7`, 30 rows) has entries with the same rarities and dates for four of them by name, and two entries dated 2026-03-19 (5★) and 2026-04-23 (4★) whose Japanese names were not matched to "Mare" and "Hameow" with certainty (**Inferred** match by date and rarity). The Japanese list has two more rows than the English table; which ones was not established. **Unverified.**

Official Global notices (read 2026-12-13) confirm two of the six by name: Hazama, notice 589, Ver 3.10.0, 2024-12-05, "the new Sidekick Hazama" (`https://news-ap.another-eden.games/asset/notice_v2/view/589?language=en`); Mare, notice 776, Ver 3.14.50, 2026-03-19, "the new Sidekick Mare" (`https://news-ap.another-eden.games/asset/notice_v2/view/776?language=en`). Pisce, Thysía, Kuramaru, Hameow, Iridian and Lord Ukulele were **not found** in official text; the notice archive is mostly from 2023 onward and older notices are missing.

### Iridian: one Sidekick or three?

- **Source (EN wiki):** three entries with three different IDs, the same owner and the same release date, described as "forms" obtained separately.
- **Source (Japanese wiki):** three separate rows on the Sidekick list, attack, defense and recovery types, each 4★, each with a different element and role, all dated 2024-01-26 (Ver 3.5.50). The mapping of those rows to "Iridian" is **Inferred** from the date and the three types.
- **Inferred:** a player can hold more than one form, since the forms are obtained one by one.
- **Unverified:** whether the forms are three separately assignable Sidekicks (so that one could be Main and another Sub in the same party) or three configurations of one Sidekick of which only one is active. Neither wiki's list says. The Iridian pages and the growth-path page were not opened.

Both sources list three rows, which leans towards three entries. That is not enough to change saved-team semantics. Recommendation: keep the single `iridian` entry resolvable and do not split it until the assignment rule is read from a page or seen in the client. If it is split later, `iridian` must stay as a legacy id that saved teams can still resolve.

### Choco

- **Source (EN wiki):** released 2026-06-18, 5★, obtained from the finale of "Memories of Another Sky".
- **Source (Japanese wiki):** joins in the epilogue of that collaboration (`https://anothereden.game-info.wiki/d/%a5%c1%a5%e7%a5%b3`); the site's front page says the collaboration has ended and cannot currently be played. For the Japanese version.
- **Source (official):** notice 822 (Ver 3.15.60, 2026-06-18, `https://news-ap.another-eden.games/asset/notice_v2/view/822?language=en`) says progressing through the Symphony lets Choco join as a Sidekick, and that the Symphony was available until 2026-07-06 14:59 UTC. Its list of what stops being available afterwards includes "Unobtained Memories of Another Sky characters" and story progress. It does not name Choco in that list.
- Conclusion: Choco is a real, released Sidekick that players who took part can own. Whether new players can still obtain it on Global is very probably no (**Inferred** from notice 822: the story that grants it is no longer playable), but no official sentence says so. EdenForge's "historical" label is about recruitability, not existence, and players who own Choco must be able to assign it. Showing it as a normal entry with a note "limited-time collaboration" is accurate under either answer.

### Mechanics

Three sources. The EN wiki Sidekick page (`https://anothereden.wiki/w/Sidekick`) was read in the first pass and not re-read; its last content revision is dated 2024-06-06 (revision 303182, from the MediaWiki API), so later game changes may be missing from it. The Japanese wiki's mechanics page is `https://anothereden.game-info.wiki/d/%a5%d0%a5%c7%a5%a3` (read 2026-12-13); it calls the two positions front and back. Japanese terms corroborate mechanics only, not English names.

| Topic                                                                          | What is established                                                                                         | Where                                                                                                               | Label                     |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Two positions                                                                  | A party has at most two Sidekicks, one in each position (EN: Main and Sub)                                  | EN wiki Sidekick page; Japanese wiki mechanics page                                                                 | Source, two sources       |
| What each does                                                                 | The Main uses all its skills. The Sub contributes only its Auras.                                           | both                                                                                                                | Source, two sources       |
| Auto action                                                                    | The Main acts automatically every turn, in speed order                                                      | Japanese wiki                                                                                                       | Source, one source        |
| Swapping                                                                       | Main and Sub can be swapped in battle; the swap does not use a turn                                         | EN wiki (swap); Japanese wiki (no turn cost)                                                                        | Source                    |
| Charge                                                                         | Charge is shared among the party's Sidekicks. The Charge Skill is used by the Main and fires when selected. | EN wiki; Japanese wiki                                                                                              | Source                    |
| Skills by rarity                                                               | 3★: Auto Skill only. 4★: adds the first Aura. 5★: adds the second Aura and the Charge Skill.                | Japanese wiki; consistent with the EN table's skill counts (1, 2, 4) and with the EN page's "Charge Skills need 5★" | Source, two sources agree |
| Acquisition                                                                    | Some join when the 5★ class of a specific owner form is unlocked; others through story, events or quests    | EN `Sidekicks` table, `Obtain` and `Owner` columns                                                                  | Source                    |
| Sub without a Main                                                             | Not stated by either source                                                                                 |                                                                                                                     | Unverified                |
| Two styles of one Sidekick as Main and Sub together                            | Not stated by either source                                                                                 |                                                                                                                     | Unverified                |
| Duplicates (the same Sidekick in both positions)                               | Not stated                                                                                                  |                                                                                                                     | Unverified                |
| Which named skill is the Auto Skill, an Aura or the Charge Skill, per Sidekick | The EN table lists skill names without a type                                                               |                                                                                                                     | Unverified                |
| Whether not owning the owner character blocks using a Sidekick                 | Not stated                                                                                                  |                                                                                                                     | Unverified                |

Official Global text found (**Source**, official, read 2026-12-13):

- Notice 379 (Ver 3.0.100, 2023-02-24, `https://news-ap.another-eden.games/asset/notice_v2/view/379?language=en`), the Sidekick launch notice: Sidekicks act through Auto Skills, which also build Charge; 5★ Sidekicks have Charge Skills; Sidekicks use their own equipment; an Aura lasts for the rest of the battle but ends if its caster is defeated. The official site's 3.0 page (`https://en.another-eden.jp/3.0/`) also says they support the party automatically with Auto Skills.
- Steam post for Ver 3.7.10 (2024-05-09, `https://store.steampowered.com/news/app/1252600/view/5768625435393938324`): after encountering Yakumo's Another Style, "you will be able to change Kumos to Another Style via the Sidekick Details screen".
- **Consequence:** a Sidekick's Another Style is a style switched on the one Sidekick, not a second Sidekick. So two styles of one Sidekick cannot both be in a party, because the player holds one Sidekick with a chosen style (**Inferred** from that sentence; the general rule is not stated). EdenForge models `kumos` and `kumos-as` as two entries, which lets a team assign both. The existing warning for that case is right in substance and could become a hard rule once a second source confirms it.
- The terms "Main Sidekick" and "Sub Sidekick" do not appear in any official text read. The Main/Sub rule rests on the two wikis.

Recommendations:

- Drop the blanket warning "Sub Sidekick assignment rules are not verified": the basic rule has two independent sources. Keep a warning only for two styles of one identity in Main and Sub, and for a Sub without a Main, both still unverified.
- Replace "Candidate" and "Candidate · seen in owner screenshots" with the Sidekick's rarity or nothing.
- Add the six missing entries in a reviewed catalog update, and record rarity and the owner form for all entries at the same time, since the source has both.
- Rarity matters for the team builder: a 3★ or 4★ Sidekick has no Charge Skill, and a 3★ one has no Aura, so it contributes nothing as a Sub. That is a factual hint EdenForge could show once rarity is recorded. **Inferred** from the table above.
- Fix the display name "Lord Ukulele" and keep the id `ukelele`.
- Do not infer ownership of a Sidekick from ownership of its owner character: the source ties it to the 5★ class of a specific style, which EdenForge cannot see from "owned".

## Compatibility notes for any catalog change (Code)

Unknown form IDs are kept, never dropped, in collections, cloud rows, shared links, teams, team shares and strategy snapshots. `scripts/catalog.ts --public` and `verify-catalog.ts` reject removed forms and changed `id`/`identityId`. There is no runtime alias mechanism.

| Change                            | Consequence                                       | Approach                              |
| --------------------------------- | ------------------------------------------------- | ------------------------------------- |
| Rename a display name             | None for stored data                              | Safe                                  |
| Add a form                        | None                                              | Safe                                  |
| Change Stellar eligibility        | No stored data changes; display and counts change | Safe with the "recorded by you" state |
| Widen rarities, add personalities | None                                              | Safe                                  |
| Remove or merge a form/identity   | Stored references become "outside this catalog"   | Avoid; needs an alias ledger first    |
| Change a Sidekick id              | Saved teams show "Unavailable Sidekick"           | Keep old ids resolvable               |
