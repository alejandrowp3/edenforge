# Independent review of PR 51: dispositions

Status: the documentation was accepted by the second independent review (on HEAD `9e80475`). That review did not resolve the source-reuse permissions, and this document does not claim it did.

Review: "GD1–GD3 Research Review and First Catalog Correction", on HEAD `8485ce6`. Dispositions in this revision, 2026-12-13.

| Finding              | Disposition                                                                                                                                                                                                                                                                                                           | Where                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| F51-01 Source access | Assistant-driven access to the EN wiki stopped; none since the first pass. No other browser, user agent, mirror, cache, proxy or Cargo query. Nothing scheduled. The owner may read the wiki personally.                                                                                                              | `integrity-hotfix-plan.md` D6                                  |
| F51-01 Publication   | The two research registers are removed from the branch by a normal commit and kept in ignored local storage. History is not rewritten; an attribution and licence notice covers commit `8485ce6`. Sample rows attributed. No further substantial source-derived data to be published until D4, D6 and D7 are settled. | `source-evaluation.md`, "Publication of the research register" |
| F51-02 SaGa          | Gustave, Asellus and Polka: playable on Global, confirmed by the publisher press release, the official SaGa site and the Google Play event. Exact form characteristics and Stellar Awakening not established; `stellar` stays absent. The earlier inference from the Encounter list is withdrawn.                     | `catalog-integrity-audit.md`                                   |
| F51-03 Freshness     | Game version, review date, verified coverage and field evidence are separated. The Credits draft no longer says every value was checked. 385 is called provisional.                                                                                                                                                   | `source-evaluation.md`, `sources-and-credits-proposal.md`      |
| Rollback             | Corrected: reverting an addition would orphan player records, so a published ID is permanent and is marked rather than deleted.                                                                                                                                                                                       | `integrity-hotfix-plan.md` section 4                           |
| GD1-A                | Implemented as its own Draft PR from `main`, not in this branch.                                                                                                                                                                                                                                                      | separate PR                                                    |
| UX1                  | Separate specification for review.                                                                                                                                                                                                                                                                                    | `ux1-compact-guest-links.md`                                   |
| Sources and Credits  | Rewritten as a small implementation proposal.                                                                                                                                                                                                                                                                         | `sources-and-credits-proposal.md`                              |

## Permitted further research, official Global sources only

Done from notices already downloaded and the official pages above; no new wiki access.

| Topic                        | Result                                                                                                                                                                                                                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mazrika-as` Stellar         | Notice 891 lists Mazrika AS as a new Encounter character and its skill list includes skills available "upon Stellar Awakening and unlocking the Stellar Board"; notice 899 names "Mazrika Another Style (Sariel)". No sentence states eligibility outright. Left absent; not in GD1-A. |
| SaGa unlock and progression  | Join through the Symphony quests (press release, Play event). End date not read.                                                                                                                                                                                                       |
| Hazama, Mare                 | Named as new Sidekicks in notices 589 and 776 (see the audit).                                                                                                                                                                                                                         |
| Other Sidekick announcements | None found beyond those in the audit.                                                                                                                                                                                                                                                  |
| Spoiler-safe names           | `vares`: official Global text uses only "Azure Retainer" (Steam, notice 668). Applied in GD1-A.                                                                                                                                                                                        |

The 173 negative Stellar values stay unresolved. Absence from an announcement is not taken as ineligibility, and Japanese data is not used for Global terminology.

## Owner decisions still open

- D3 is decided: the owner keeps the existing artwork. Redistribution rights remain unresolved.
- D4 sending the maintainers message, D6 any resumption of assistant access, D7 licensing route.
- Whether to keep commit `8485ce6` in history as is (recommended: yes, with the notice) or take a separately reviewed destructive step.
- Whether to run the optional parity seed for GD1-A's three metadata rows after release.
