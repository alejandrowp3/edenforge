# Sources and Credits page: proposal

Draft wording for a public page at `/credits` (or a section of an existing About page). Proposal only; nothing is implemented. Bracketed items are owner decisions or values filled at release time. Background: `source-evaluation.md` (licensing) and `artwork-and-ux-audit.md` (artwork).

Placement: linked from the footer of every screen and from the collection's catalog-freshness line. Plain text, readable on a phone, no images required.

---

## Sources and credits

EdenForge is a free, unofficial fan project for _Another Eden: The Cat Beyond Time and Space_. It is not affiliated with, endorsed by or sponsored by WFS or any other rights holder. _Another Eden_ and its characters, names and artwork belong to their respective owners.

### Character and Sidekick data

EdenForge's character catalog records which playable forms exist and, for each form, its style, rarity range, element, weapon and armor type, Light or Shadow, personalities and Stellar Awakening eligibility.

|                                 |                                                                                                                                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checked through                 | Global version [3.18.0]                                                                                                                                                                |
| Last reviewed                   | [date]                                                                                                                                                                                 |
| Stellar Awakening last reviewed | [date]                                                                                                                                                                                 |
| Sidekicks last reviewed         | [date]                                                                                                                                                                                 |
| Coverage                        | [Every released playable form on the Global version, including 3★ and 4★ forms / 5★-capable forms only — depends on decision D2]. Forms released after the review date may be missing. |

Where the data comes from:

- **Official Global announcements** from WFS: in-game notices, the official site `https://en.another-eden.jp/` and the Steam announcements. Used first, for releases and English names.
- **The Another Eden Wiki** (`https://anothereden.wiki/`), written by its community contributors. Used as the main reference for the roster and per-form details. [Route 2 only:] _The catalog data file is adapted from the Another Eden Wiki's data, which is available under the Creative Commons Attribution-ShareAlike 4.0 licence (`https://creativecommons.org/licenses/by-sa/4.0/`). EdenForge changed it: values are normalised to EdenForge's format, matched to EdenForge's form IDs and checked by hand. The adapted catalog file is available under the same licence at [link to the file]._ [Route 1 only:] _Facts were checked against the Another Eden Wiki and recorded independently._
- **The Another Eden game-info wiki** (Japanese, `https://anothereden.game-info.wiki/`), used only to cross-check game mechanics and timing. No content is copied from it.

Every value in the catalog has been checked by a person against at least one of these sources. A value that has not been checked is shown as "Not verified yet" rather than guessed. AI tools are not used as a source of game facts.

### Found a mistake?

[Report it here: link to the GitHub issue form.] Please include a link to where you saw the correct information. Reports are checked against sources before anything changes.

### Character portraits

[Option A, portraits kept:] Character portraits are game artwork owned by the game's rights holders. EdenForge obtained them from the Another Tier fan database (`https://anothertier.com/`) and has not obtained permission from the rights holders to redistribute them. They are shown to help players recognise characters. If you are a rights holder and want them removed, [contact].

[Option B, portraits disabled:] EdenForge does not show game artwork. Character crests are original designs.

### EdenForge's own design

- Typeface for the wordmark: Marcellus, SIL Open Font License 1.1. Interface typeface: Source Sans 3, SIL Open Font License 1.1.
- Icons: [Lucide, ISC licence / drawn for EdenForge — pending the check recommended in `artwork-and-ux-audit.md`].
- Logo and hourglass symbol: [author].
- EdenForge was built with the help of AI coding assistants. Game data is checked by people, as described above.

### Source code

[Link to the repository and its licence. The repository has no licence file today; choosing one is part of this decision.] [Route 2 only:] The catalog data files in `public/data/` are licensed separately under CC BY-SA 4.0; see the notice in that folder.

---

## Notes for the owner

| Item                                    | Why it is worded this way                                                                                                                                                                                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Unofficial", "not affiliated"          | The site's name and look must not suggest an official product.                                                                                                                                                                                                 |
| Separate review dates                   | Stellar Awakening changes about every two weeks; the roster on each update; Sidekicks rarely. One date would overstate freshness.                                                                                                                              |
| "Checked through Global version 3.18.0" | Confirmed from official notices on 2026-12-13. Update it only from an official source.                                                                                                                                                                         |
| CC BY-SA attribution                    | The licence asks for the creator, a licence link, and an indication of changes. "The Another Eden Wiki contributors" with a link to the wiki satisfies the creator element; confirm the preferred credit with the maintainers (`wiki-maintainers-message.md`). |
| No logos                                | Neither the game's logo nor the wiki's is needed; text links suffice and avoid trademark questions.                                                                                                                                                            |
| Portrait wording                        | States the facts recorded in the repository (`docs/release-2.0-runbook.md`: no redistribution permission was obtained). It must not claim permission that does not exist.                                                                                      |
| AI sentence                             | Addresses the moderators' concern directly and truthfully.                                                                                                                                                                                                     |
