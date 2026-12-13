# Integrity hotfix, catalog pipeline and roadmap

Proposal only. Nothing here is implemented. Evidence is in `catalog-integrity-audit.md`, `catalog-discrepancies.json`, `artwork-and-ux-audit.md` and `source-evaluation.md`. Section 1 is being implemented separately in Draft PR 49; it is kept here for reference and not changed by this research.

## 1. Immediate hotfix (no catalog data change)

Safe to implement as soon as the scope is accepted. No source verification is needed, because every item removes or restricts something.

| #   | Change                                                                    | Files                                                                                                                                                                                                                                                                                                                                                                                                                             | Acceptance                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Remove Character Build from Production                                    | `src/components/app-shell.tsx` (filter the `build` item outside development; hide the "Future reference" heading when empty; derive mobile grid columns from the visible count), `src/features/collection/entry.tsx` (render `BuildPreview` only in development, load it dynamically so the invented strings leave the production bundle), `tests/browser/csp-sweep.mjs` (tolerate the missing nav item), `docs/design-system.md` | In a production build there is no "Build" item at any viewport, the screen cannot be reached, and a search of the client bundle for "Grasta of Valor" finds nothing. Still available under `pnpm dev`.                                                         |
| H2  | Stop new Stellar Awakening records on forms without confirmed eligibility | `src/components/codex/forms.tsx`, `src/components/codex/controls.tsx`, `src/features/collection/detail.tsx`, `src/features/collection/dialogs.tsx`, `src/features/collection/edits.ts` (`awaken` refuses when the form is not `stellar: true` and the player has no existing record)                                                                                                                                              | On a form with absent or `false` eligibility the control cannot create a record. A form that already has one shows it as recorded by the player, and it can be cleared. Stored collections, imports, exports, shared links and cloud rows are unchanged.       |
| H3  | Honest wording for existing unsupported records                           | `src/components/codex/navigation.tsx`, `src/features/collection/stats.ts`                                                                                                                                                                                                                                                                                                                                                         | Verified count excludes them (already true); label reads "recorded by you, not confirmed".                                                                                                                                                                     |
| H4  | Sidekick wording                                                          | `src/features/team-builder/sidekicks.ts`, `console.tsx`, `editor.tsx`, `formation.ts`                                                                                                                                                                                                                                                                                                                                             | No "Candidate" or "seen in owner screenshots" in the UI. The blanket "Sub Sidekick assignment rules are not verified" warning is removed; the warning for two styles of one Sidekick stays. The "list is incomplete" notice stays until the roster is updated. |
| H5  | Sorting                                                                   | `src/features/collection/filters.tsx`, `screen.tsx`                                                                                                                                                                                                                                                                                                                                                                               | "Catalog order" removed; "Least complete" renamed "Missing first". A stored preference of the removed option falls back to Name.                                                                                                                               |
| H6  | Guest link explanation                                                    | `src/features/collection/dialogs.tsx`                                                                                                                                                                                                                                                                                                                                                                                             | The dialog says the link contains the whole collection and that signing in gives a short, revocable link.                                                                                                                                                      |

Tests: one per item in `tests/` (H1 nav and bundle check, H2 edit refusal plus preservation of an existing record, H5 preference fallback), plus the existing lint, type check and production build. Browser validation per `AGENTS.md` at 390×844 and desktop.

Server-side validation of Stellar records is deliberately **not** in the hotfix: rejecting stored values would break existing cloud collections and imports.

## 2. Needs source-backed review before shipping

Updated after the second research pass. Each item can ship on its own.

| #   | Change                                                                                                 | Evidence status                                                                        | Depends on                                                |
| --- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| C1a | Stellar Awakening `true` for `laclair`, `zeviro`                                                       | EN wiki and official Global notices per exact form; Japanese wiki agrees               | Nothing beyond D1                                         |
| C1b | Stellar Awakening `true` for `mazrika-as`                                                              | EN wiki; official notice lists its Stellar skills; Japanese wiki agrees                | D1                                                        |
| C1c | Stellar Awakening `false` for 173 forms                                                                | EN wiki Cargo rows only                                                                | D1, D6 (a page-level spot check of a sample by the owner) |
| C1d | `asellus`, `gustave`, `polka`                                                                          | EN wiki only. The official 3.18.0 notice names them only as Symphony story characters. | Stay absent until checked.                                |
| C2  | Rarity ranges for 56 forms; rarity for the four 2026-12-03 forms; armor and Light/Shadow where missing | EN wiki Cargo rows                                                                     | D1                                                        |
| C3  | Sidekicks: six missing entries, rarity and owner for all, "Lord Ukulele", Choco note                   | EN wiki table; Hazama and Mare also official                                           | D1. Iridian is **not** split (see the audit).             |
| C4  | `vares`: display "Azure Retainer", keep "Vares" as alias                                               | Official Global notices use only "Azure Retainer"                                      | Owner wording decision                                    |
| C5  | `necoco-ac` name, six substantive element differences, `strawboy`                                      | EN wiki rows disagree with the catalog                                                 | A page check each; low priority                           |
| C6  | Personalities: 840 missing tags on 285 forms                                                           | EN wiki Cargo rows                                                                     | D1, D7 (this one is close to copying a table)             |

Every change also updates `data/catalog-manifest.v1.json`. `scripts/verify-catalog.ts` currently forbids an absent value becoming `false` and pins `laclair`/`zeviro` as unresolved, so C1 must change those rules in the same PR.

## 3. Larger, independent pieces

- Missing forms (decision D2): 18 Normal Styles of identities EdenForge already has, 12 low-rarity characters, 23 3★-only characters. Six unreleased placeholders are never added.
- Class names: a new catalog field; needed for the first Character Build increment.
- Portrait decision (D3) and the Sources and Credits page (`sources-and-credits-proposal.md`).
- Guest link version 2 and roster image export (`artwork-and-ux-audit.md`).
- Factual Character Build, catalog freshness display, player-submitted corrections (`artwork-and-ux-audit.md`, Part C).

## 4. Catalog maintenance pipeline (design, not code)

Recommended: **operator-run, local, human-reviewed.** No runtime dependency on any wiki; the published catalog stays a versioned file in the repository. Nothing runs on a schedule, in CI or on a server. No step below may start before decisions D4 and D6.

### Files

| File                                             | Committed?                  | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------ | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/catalog-bindings.v1.json`                  | Yes                         | One entry per EdenForge form and Sidekick: `{ "formId": "chiyo-as", "source": "anothereden.wiki", "pageId": 2239, "page": "Chiyo (Another Style)" }`. Bound by page id, because page names can be renamed and the wiki `Id` is shared across styles. Special cases are explicit: one form bound to several pages (`strawboy`), a form whose page name differs from its EdenForge name (`necoco-ac`), and `"ignore": true` for rows deliberately not tracked (unreleased placeholders). |
| `research/catalog-snapshots/<date>/`             | No (`research/` is ignored) | The raw responses of one acquisition run, with the request list, the date and the wiki revision ids of the bound pages. Kept locally for comparison and as the record of what was read.                                                                                                                                                                                                                                                                                                |
| `research/catalog-reports/<date>.md` and `.json` | No                          | The diff report for one run                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `data/catalog-manifest.v1.json`                  | Yes                         | Accepted changes with their evidence (section 5)                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### Steps

1. **Acquire.** The operator runs one local command. It makes a fixed, small set of paged `cargoquery` requests (`order_by` on `_pageID`, `limit` 200, at least a few seconds apart, an honest user agent naming EdenForge and a contact), plus one `prop=revisions` request for the bound pages. Only the fields EdenForge models are requested; no skill text, no obtain text, no images. If the response is a bot check or an error, the run stops; it never retries around a block. Allowed only if the maintainers agree to scripted access (D4). Until then, the acquisition is the owner reading the Characters table in a browser.
2. **Normalize.** Convert each bound row to EdenForge's shape: lower-case element list without "none" unless D-elements says otherwise, rarity list from Min..Max, style code from `Style` and `IsAlter`, boolean `stellar`. Unknown vocabulary (a new weapon type, "Pierce" against "Piercing") is reported, never guessed.
3. **Diff.** Compare with the current catalog and with the previous snapshot. Report, per form: changed fields with old and new value and the page's revision id; rows with no binding (new releases); bindings whose page vanished; conflicts with a value that has `official` or `client` evidence (those are never overwritten, only flagged). The report also lists rows whose page revision changed although no modelled field did, so a reviewer can spot template changes.
4. **Review.** A person goes through the report and marks each change accepted or rejected. A new release, a Stellar change and any name change also need an official Global notice or a client observation before acceptance. Rejected changes are remembered so the next run does not raise them again unless the source changes.
5. **Apply.** A second local command writes only accepted changes into the catalog source, adds evidence entries to the manifest, then runs `pnpm catalog:update --public` and `pnpm catalog:verify`. The result goes through a normal PR with the report attached.
6. **Rollback.** Every catalog change is a normal commit, so the rollback is a revert PR. Because the verify script refuses removed forms and changed IDs, a rollback can only narrow or revert values, never orphan stored player data. The snapshot of the previous run stays available locally to show what changed.

Safety rules carried by the design:

- Additions only create new IDs; existing IDs and identities never change.
- A value with higher-ranked evidence is never replaced by a lower-ranked one automatically.
- Nothing is fetched by the deployed app or by CI.
- The pipeline is the documented, reviewable path; manual edits still go through the same manifest evidence.

Alternatives considered:

| Approach                    | Verdict                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Manual edits only           | Accurate but the Stellar field goes stale every two weeks; this is how the 179 unknowns happened             |
| Fully automated sync        | Rejected: publishes unreviewed data, depends on wiki availability and permission                             |
| Runtime fetch from the wiki | Rejected: breaks when the wiki is down, its bot protection blocks servers, and its `robots.txt` rules it out |

## 5. Evidence model

Per fact that the catalog asserts, in the manifest (not in the public JSON):

| Field                                            | Required                   |
| ------------------------------------------------ | -------------------------- |
| Form or Sidekick ID, field name, value           | Yes                        |
| Source URL                                       | Yes                        |
| Date checked                                     | Yes                        |
| Evidence type: `official`, `client`, `community` | Yes                        |
| Source revision or game version                  | Optional                   |
| Conflict note                                    | Only when sources disagree |

One evidence entry may cover a batch ("Stellar eligibility for these 173 forms, EN wiki Characters table, 2026-12-13"), so routine maintenance stays practical. Add `releaseDate` and a `reviewedThrough` version to the catalog so the app can show "Catalog checked through version X on date Y".

Conflict rule: official Global > Global client observation > EN wiki > JP sources. If they disagree and the higher source is silent, the field stays unknown.

## 6. Owner decisions required

| #   | Decision                                                                                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Accept the Another Eden Wiki (EN, CC BY-SA 4.0) as evidence for roster, rarity and Stellar eligibility, with attribution in the app?                                                                                                |
| D2  | Should EdenForge track 3★ and 4★-only forms (53 missing), or state that it tracks 5★-capable forms only?                                                                                                                            |
| D3  | Portraits: keep with explicit credit, or disable until permission exists?                                                                                                                                                           |
| D4  | Contact the wiki maintainers (their Discord) about Cargo queries and assistant-driven reading? This is the owner's message to send; a draft is in `wiki-maintainers-message.md`.                                                    |
| D5  | Approve the hotfix scope in section 1? (Handled in Draft PR 49.)                                                                                                                                                                    |
| D6  | The wiki's `robots.txt` disallows AI assistants acting for a user (`Claude-User` and others). Should all further wiki reading for EdenForge be done by the owner personally, until the maintainers say otherwise? Recommended: yes. |
| D7  | Licence route for the catalog file: independent facts with citations, or a CC BY-SA 4.0 catalog file adapted from the wiki (see `source-evaluation.md`)? Recommended: CC BY-SA, if D4 is answered positively.                       |
| D8  | `vares`: show "Azure Retainer" (the only name in official Global text) with "Vares" as alias?                                                                                                                                       |

## 7. Roadmap

1. Hotfix H1–H6 (Draft PR 49).
2. **Next catalog increment, proposed: C1a + C4.** Set `stellar: true` on `laclair` and `zeviro` and fix the `vares` display name. Three forms, all backed by official Global notices naming the exact form, so the review needs no wiki access. It also removes the two pinned "unresolved" entries from `verify-catalog.ts`, which is the change the rest of C1 needs. Small enough to review in one sitting.
3. C1b, C2, C3 with evidence, plus `reviewedThrough` and review dates shown in the app.
4. C1c (the 173 `false` values) once D6 is settled and a sample has been checked page by page.
5. Sources and Credits page; portrait decision applied.
6. Missing forms per D2, starting with the 18 Normal Styles of existing identities (no new identities, no new portraits needed for the crest fallback).
7. Pipeline, if D4 is agreed.
8. Guest link v2; roster image export.
9. Character Build, starting from the character-sheet increment.

## 8. Remaining gaps

This research is not complete. Open items, by area:

**Characters**

- Per-page checks of the six Stellar Awakening forms on the EN wiki were not done in the second pass (D6). `asellus`, `gustave`, `polka` have no official confirmation of Stellar Awakening, and the official 3.18.0 notice does not list them as encounter characters. Whether they are ownable forms on Global needs a client observation or a later notice.
- The 173 `false` values rest on Cargo rows only; no page was spot-checked.
- Global display names for `necoco-ac` ("Necoco" against "Nekoko") and for Vares in the in-game roster: not observed in the client.
- Strawboy: one form or five on Global.
- The six substantive element differences: not checked on pages.
- Class names: compared nowhere, because the catalog has none.
- `UpgradeType` in the source: meaning unknown.
- The first audit's rarity count (59) against this pass's (56): unexplained because the first list was not saved.

**Sidekicks**

- Whether a Sub can be set without a Main; duplicates; which skill of each Sidekick is the Auto Skill, an Aura or the Charge Skill.
- Iridian: three assignable Sidekicks or one with three forms.
- "Lord Ukulele", Pisce, Thysía, Kuramaru, Hameow, Iridian: no official text found.
- Choco: whether new players can still obtain it on Global.
- The EN wiki Sidekick page was last revised in 2024 and was not re-read.
- Two Japanese list rows not matched to English names with certainty; the Japanese list has two more rows than the English table.

**Sources**

- Reddit (community tools, player workflows, the moderators' full complaint): blocked; nothing researched.
- Altema: blocked (HTTP 403); its Stellar Awakening, Sidekick and terms pages unread.
- Anaden Yakata: in maintenance.
- The EN wiki's copyright page ("unless otherwise noted") and the Japanese wiki's host terms: not read.
- The wiki maintainers have not been contacted; the message has not been sent.
- Official notices older than 2023 are missing from the notice index.

**Product research (Part C)**

- Link lengths were measured in Node, not in a browser.
- Whether the portrait Blob store sends cross-origin headers (needed for image export): not checked.
- No live click-through of the app was done in either pass.
