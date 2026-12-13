# Sources and Credits page: implementation proposal

A small, independent increment: one static page and one footer link. Proposal only; nothing is implemented. Bracketed items are filled at release time or depend on an owner decision. Background: `source-evaluation.md` (sources, licensing, publication) and `artwork-and-ux-audit.md` (artwork).

## Scope

| Item         | Proposal                                                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route        | `/credits`, a static server component. No data fetching, no new dependency.                                                                                      |
| Entry points | A "Sources and credits" link in the app shell footer and on the read-only shared pages; later from the catalog-freshness line.                                   |
| Values       | Game version, review dates and coverage numbers read from `data/catalog-manifest.v1.json` and the catalog at build time, so the page cannot drift from the data. |
| Components   | Existing design-system typography, links and tables only.                                                                                                        |
| Tests        | One unit test that the page's facts come from the manifest; one browser check at 390 × 844 and desktop for headings, links and keyboard focus.                   |
| Not in scope | Portrait removal (D3) and any data licence change (D7) are separate decisions; the page states whatever is true at release.                                      |

Every sentence below must be true on the day it ships. If a bracketed fact cannot be filled truthfully, the sentence is removed, not softened.

---

## Draft page text

### Sources and credits

EdenForge is a free, unofficial fan project for _Another Eden: The Cat Beyond Time and Space_. It is not affiliated with, endorsed by or sponsored by WFS or any other rights holder. _Another Eden_ and its characters, names and artwork belong to their respective owners.

### Character and Sidekick data

|                                       |                                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Current Global game version           | [3.18.0], from official announcements. This is the game's version. It does not mean the catalog is complete for it.              |
| Catalog last reviewed                 | [date]. The review was partial.                                                                                                  |
| Stellar Awakening last reviewed       | [date]                                                                                                                           |
| Sidekicks last reviewed               | [date]                                                                                                                           |
| Coverage                              | [332] playable forms. Many 3★ and 4★ forms are not included yet, and forms released after the review date may be missing.        |
| Confirmed from official announcements | [For example: Stellar Awakening for named forms; the display name of Azure Retainer.]                                            |
| Not yet verified                      | [For example: Stellar Awakening for most forms, rarity ranges, elements, personalities. Shown in the app as "Not verified yet".] |

Where the data comes from:

- **Official announcements** from WFS: in-game notices, the official site (`https://en.another-eden.jp/`) and the Steam announcements. These come first for releases, English names and Stellar Awakening.
- [Only if true at release, and only in the form agreed under D4 and D7:] **The Another Eden Wiki** (`https://anothereden.wiki/`), by its community contributors, was used to find discrepancies, which were then checked against official announcements. [If any data adapted from the wiki is published:] _That data is adapted from the Another Eden Wiki, © its contributors, under CC BY-SA 4.0 (`https://creativecommons.org/licenses/by-sa/4.0/`). EdenForge changed it by normalising values and matching them to its own form IDs. The adapted file is available under the same licence at [link]._
- **The Another Eden game-info wiki** (Japanese, `https://anothereden.game-info.wiki/`) was used only to cross-check mechanics and timing. No content is copied from it.

AI tools are not used as a source of game facts.

### Found a mistake?

[Link to the GitHub issue form.] Please include a link to where you saw the correct information. Reports are checked against sources before anything changes.

### Character artwork

[If D3 is applied, recommended:] EdenForge does not show game artwork. The character crests are original designs.

[If portraits are still shown:] Character portraits are game artwork owned by the game's rights holders. EdenForge obtained them from the Another Tier fan database (`https://anothertier.com/`). Permission to redistribute them has not been obtained from the rights holders. If you are a rights holder and want them removed, [contact].

### EdenForge's own design

- Typefaces: Marcellus and Source Sans 3, both under the SIL Open Font License 1.1.
- Icons: [only after the check in `artwork-and-ux-audit.md`: "based on Lucide, ISC licence" or "drawn for EdenForge"].
- Logo and hourglass symbol: [author, once recorded].
- EdenForge was built with the help of AI coding assistants.

### Source code

[Link to the repository.] [Only once a licence has been chosen: "The code is available under [licence]."] The repository has no licence file today, so the page must not name one.

---

## Notes for the owner

| Item                                                               | Why it is worded this way                                                                                                                                                 |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Unofficial", "not affiliated"                                     | The name and look must not suggest an official product.                                                                                                                   |
| Version, review date, coverage and field status are separate lines | The current game version says nothing about catalog completeness. Each line has to be true on its own (F51-03).                                                           |
| No claim that every value was checked                              | Most values came from earlier imports and have not been checked one by one. Only fields with evidence in the manifest may be called confirmed.                            |
| No total for the full roster                                       | Counts such as 385 are provisional until all candidate forms and source semantics are validated.                                                                          |
| Wiki line conditional                                              | It may only describe how the wiki was actually used, and only in the form the maintainers accept.                                                                         |
| CC BY-SA attribution                                               | The licence asks for the creator, a licence link and an indication of changes. Confirm the preferred credit with the maintainers.                                         |
| No logos                                                           | Text links suffice and avoid trademark questions.                                                                                                                         |
| Artwork wording                                                    | States the facts recorded in the repository (`docs/release-2.0-runbook.md`: no redistribution permission was obtained). It must not claim permission that does not exist. |
| AI sentence                                                        | Addresses the moderators' concern directly and truthfully.                                                                                                                |
