# EdenForge — Team Builder independent domain research

**Research date:** 2026-12-04  
**Status:** Discovery evidence; not an approved specification or implementation authorization.  
**Scope:** Another Eden: The Cat Beyond Time and Space, global mobile game. Not Another Eden Begins.  
**Repository baseline:** `feat/team-builder`, discovery commit `68dc13cf1f2e1cfc4e8103302f1e70cf23504c67`.  
**Companion document:** `docs/team-builder-brief.md`.

## 1. Purpose and evidence discipline

Team Builder is a central product capability, not a generic six-character roster editor. It must support planning around actual combat and progression goals, and eventually connect collections, builds, equipment, Grasta, and boss strategies. This independent review challenges the original discovery rather than replacing it. No application code, production changes, schema migrations, or third-party data ingestion are authorized by this document.

Evidence labels used below:

- **Official:** supported by WFS documentation or announcements.
- **Documented:** a specific secondary source supports the claim; current global-client behavior and exceptions may still need testing.
- **Community corroboration:** player reports support the claim, not a definitive developer rule.
- **Open:** not sufficiently established; do not encode as a hard game constraint.
- **Proposal:** a product/design choice, not a game fact.

Sources were retrieved during the independent review on December 4, 2026. Japanese guides may differ from the current global client. The reviewer did not operate the game client. Recheck source dates and conditions; no claim of exhaustive coverage is made. Do not copy source datasets, skill descriptions, artwork, or ratings in bulk without permission. Public accessibility is not a reuse license.

## 2. Formation and identity

| ID | Finding | Evidence | Product consequence |
|---|---|---|---|
| F01 | Standard party has four active character positions and two reserves. | Documented [S01, S02] | Preserve ordered 4+2 formation. Allow partial plans. |
| F02 | Different styles have different abilities and can be switched on the character. | Official [S03] | Separate playable form from character identity. |
| F03 | NS/AS/ES of one identity normally cannot occupy separate slots simultaneously. | Community corroboration [S04, S05] | Verify representative current-client combinations before hard enforcement. |
| F04 | Alter identities can coexist with their originals, and should not be deduplicated by display name. | Community corroboration [S05, S06] | Preserve identity boundaries. Check alternate styles of an Alter separately. |
| F05 | Reserve swaps, Valor Chants and position-dependent effects matter. | Documented/community [S02, S11–S13] | Frontline and reserve order are meaningful; moving a slot can change a strategy. |
| F06 | Special encounters, forced participants and character-specific mechanics may constrain parties. | Open as a general rule | Do not claim every saved plan is valid for every encounter. Keep ordinary draft planning possible. |

Use stable form IDs for selection, stable identity IDs for verified exclusivity and identity-level progression. Avoid matching names or stripping style suffixes. Audit NS/AS/ES and AC/Alter variants against actual catalog mappings. Treat costumes/Alterfits separately from playable forms unless verified otherwise. Do not rewrite existing stable IDs merely to normalize presentation.

## 3. Sidekicks — material correction to the six-slot-first framing

WFS introduces Sidekicks as combat companions with automatic actions, charge abilities and conditional Auras [S07]. The Japanese guide describes two assignable positions: **main** and **sub**, a swap that does not advance the turn, Auras that may operate from the sub position, independent selection from the associated character, and some partner-dependent bonuses [S08]. It also describes recruitment via qualifying styles or events, progression by rarity/level and dedicated equipment. Its guide is dated May 23, 2025; this is strong documentary evidence, not a current-client test.

**Implication:** the strategic formation is four frontline characters + two reserves + up to two Sidekicks. Sidekicks are a distinct entity type rather than additional ordinary character slots. Treat main/sub as meaningful ordered assignments. A partner character is not a universal requirement to include a Sidekick.

Still open: complete current global roster and stable identifiers; alternative Sidekick forms and exclusivity; precise eligibility/unlock requirements; current rarity/skill/equipment variants; any exceptional restrictions; whether ownership can safely be inferred from a recorded character style (do not infer until proven). Check how the client represents a Sidekick without its partner, two assigned companions, switching, and sub-position Aura conditions. Examples of individual mechanics do not imply every Aura or skill behaves identically.

**Proposed scope:** prioritize a verified, minimal Sidekick picker for stable v0.4.0 rather than relegating the system to decoration. This is conditional on a credible roster and verified slot rules. If that prerequisite fails, explicitly defer functional Sidekicks to the next increment while retaining a compatible design. Do not ship fake choices, nonfunctional controls, or guessed Sidekick ownership. Do not build a separate Sidekick collection or equipment system without a demonstrated need and owner approval.

## 4. Players plan around an objective, not just a roster

These are useful proposed team-purpose tags, not mandatory game classes:

| Purpose | Planning concern |
|---|---|
| Superboss | Encounter-specific survival, resistances, barriers, thresholds, turn order, burst windows, equipment. |
| Farming | Reliable early damage, low action count, MP efficiency, repeatability. |
| Another Dungeon | Reward-slot Light/Shadow requirements, target character progression, route and encounter efficiency. |
| Element / Zone | Intended field effect, attack elements/types, deployment and awakening, compatible supports. |
| Story / progression | Available/free characters, flexible roles, accessible unlocks. |

A team may have multiple purposes, or none. Use optional labels and notes, not enforced templates. A slot can express an intended function even while empty (e.g., healer, Zone setter, MP support, Grasta holder); these are user-authored planning annotations, not asserted abilities. Separate slot intent from character annotations: a slot requirement may remain when replacing the character; a character-specific instruction should not accidentally move to its replacement. Decide and document move/swap/duplicate semantics in the UX brief.

### Real planning examples

- **Entrana Another Dungeon** [S14]: the guide's formation includes Felmina ES for offense, a Water Zone source, flexible character positions, optional reserve MP support (Otoha AS), and Kamlanage for Shadow progression. It couples the lineup to shared Grasta and equipment. The exact sequence, equipment and performance are guide-specific, not universal recommendations. This is evidence for flexible slots, explicit slot purposes, and separate progression totals.
- **Superboss SD-148** [S15]: a community strategy on a guide site describes reserve changes, alternate field conditions, and a second companion supporting the fight. This is a useful example of tactics spanning formation and battle state, not a recommended or verified modern clear.
- **Ogre Bane / Night Sparrow** [S16]: published strategies include defensive support and MP management involving reserve members; this illustrates why reserves cannot be modeled only as unused backups.
- **Farming** [S17]: another dungeon guide describes early damage and optional support with status/Grasta and Break interactions. Use it to investigate how players choose flexible positions.

Before design, collect several current, source-linked examples across these purposes; identify lineup, goals, flexible vs fixed slots, ownership assumptions, companion involvement, and relevant conditions. Do not import guide text as in-app content or present hypothetical examples as personally tested game clears. Examine current in-game party presets, loadouts, and any existing sharing or copy functionality; do not rely on old complaints as proof of current limitations.

## 5. Zones, damage and strategic compatibility

Zones change battle conditions. Element-oriented, attack-type-oriented and special Zones exist; some have awakened variants. [S09] documents categories and individual deployment mechanics. Do not hardcode a complete list, multipliers, or universal compatibility based on this single source.

Important distinction:

| Concept | Meaning |
|---|---|
| Character element(s) | Catalog affinity metadata. May be multi-valued or unavailable. |
| Weapon | Equipment category, not proof of every attack type. |
| Skill element / attack type | Properties of an individual action, potentially conditional. |
| Zone deployment | Ability or condition that starts a field effect. |
| Zone awakening | Capability/condition that changes an existing Zone. |
| Zone affinity | Evidence-backed compatibility of specific actions/effects, not derived merely from character tags. |
| Activation condition | Requirements such as position, timing, target, allies, progress, status, or environment. |

Common elemental labels: Fire, Water, Wind, Earth, Thunder, Shade, Crystal. Common attack-type labels: Slash, Pierce, Blunt, Magic. Treat these as illustrative categories; audit neutral/non-elemental, mixed and exceptional cases before modeling a complete taxonomy. Avoid using a generic 'other' as a false verified type.

**Proposal:** allow an optional player-selected target Zone (or plain-text strategy if a validated list is not ready). Do not assert that the lineup deploys it. Show factual distributions of recorded element/weapon metadata, including unknown/multi-element counts and whether summaries refer to frontline or whole party. Never assign a fabricated synergy score, claim actual damage coverage from weapon labels, or imply a team is optimal solely because its affinities match.

## 6. Position-dependent mechanics — concrete evidence

| Example | Source-supported observation | Design/test implication |
|---|---|---|
| Elseal AS [S11] | A skill has an additional condition requiring four Water allies in frontline. | Count the correct row and exact condition; reserve membership is not interchangeable. |
| Aldo [S12] | A Light/Shadow ability depends on at least three Light allies in frontline. | Alignment and row are distinct from total points. |
| Meryt [S13] | An effect applies to allies immediately beside the user. | Slot order and adjacency can be strategically meaningful. |
| Senya AS [S18] | A Light/Shadow ability depends on a weapon/personality-related ally condition. | A condition may involve different metadata categories. |

Yukino Alter and Lovinia AS were suggested in the earlier research as additional ordering/Zone examples. Their exact wording and applicability have not been sufficiently reverified for this handoff; treat them as further research leads, not fixtures or rules. The examples above show why the data model must preserve position. They do not justify a general-purpose skill interpreter in v0.4.0.

## 7. Light/Shadow and progression

WFS confirms a character is aligned to Light or Shadow, points cap at 255, and points influence stats and dungeon rewards [S19]. Secondary progression documentation lists extra skill, badge and Grasta slots at 80, 120 and 200 respectively, plus a stat bonus at 255 [S20]. Do not generalize how every stat is affected or every special case without more evidence.

**Proposed P0:** separate team Light and Shadow totals derived from known recorded identity-level points, displayed as incomplete when values are missing. Zero is a known value, not a replacement for missing data. Never double-count one identity or aggregate invalid duplicates without clearly marking the draft. Do not combine Light and Shadow into one total to claim a reward threshold is met. The Entrana guide lists its own five reward thresholds (24/60/120/240/360) [S14]; treat dungeon-specific thresholds as future verified data, not a universal rule for every dungeon.

Keep distinct: owned playable form, recorded rarity, catalog Stellar eligibility, recorded Stellar Awakening state, identity-level Light/Shadow, and future planned progression. An owned identity is not evidence of ownership of every form. Awakening eligibility is not awakened status. Do not infer fully unlocked Stellar boards from a single awakened flag. Selecting a character or planning a target must not write to the user's collection. No stat/damage estimator in the first release.

## 8. Capabilities and data enrichment

Another Tier is a candidate reference for strategic role discovery [S21]; it is not official game-rule documentation or a license to reproduce rankings. The following is a proposed multi-label taxonomy, not an exhaustive or validated capability model:

- Offense: single-target, AoE, counters, burst.
- Offensive support: buffs, resistance reduction, Break/amplification.
- Defensive support: cover/tank, mitigation, barriers.
- Recovery: HP/MP, cleanse, revive.
- Field control: Zone deployment, Zone awakening.
- Combat utility: barrier pierce, dispel, statuses.
- Resource control: Another Force, Stellar Burst and other resource-specific effects.
- Passive support: Auras, shared equipment effects, positioning.

For future verified capabilities retain form ID, capability type, source locator, applicable game version or observed date, conditional prerequisites, progression/awakening dependence, and confidence. Distinguish absent from unknown. Do not copy source prose or external ratings into the app; do not implement all skill-level mechanics upfront. A human-curated small verified sample can test whether a proposed taxonomy works before wider coverage. Advanced requirements, alternative suggestions and encounter checks belong in later increments, not a guessed recommendation engine.

## 9. Catalog freshness and provenance

Codex's discovery reports 322 playable forms, 211 identities, 25 Alter identities, 247 forms with personality tags and 148 forms with explicit Stellar eligibility. These are **reported baseline counts**, not a claim of a complete independently audited current global catalog. Recalculate against repository data at the actual HEAD.

The official Steam news for the original game announced version **3.18.0 on December 3, 2026**, with the SaGa collaboration and Lovely's Stellar Awakening [S22]; the accompanying release announcement names playable Gustave, Asellus and Polka [S23]. Check those entries and any other update entries against the JSON, and establish the catalog's source/version/last-verified dates. Do not claim these are definitely missing before checking. Validate global availability rather than mixing Japanese timing or Another Eden Begins results.

Produce a small catalog-delta report: stable IDs, identity mappings, observed rarity/eligibility, multi-element and personality completeness, unknowns, and Sidekick candidate coverage. Source traceability and permission matter. A complete ingestion rewrite is explicitly out of scope. Preserve historical unresolved IDs so old teams remain readable.

## 10. Proposed stable release and incremental scope

The following is an independent review proposal awaiting owner ratification; it supersedes neither the existing brief nor previous approved decisions by itself.

| Priority | Feature |
|---|---|
| P0 | Named team library, create/rename/duplicate/delete, ordered 4+2 editor, keyboard/tap/mouse reordering, empty drafts. |
| P0 | Ownership-aware searchable form picker, Owned when recorded owned forms exist, All otherwise; always permit switching. |
| P0 | Verified identity conflict handling, historical references, clear ownership and recorded progression states. |
| P0 | Team purpose labels, strategy notes, optional slot intent, factual element/weapon distribution, separate known Light/Shadow totals. |
| P0 candidate | Manual target Zone; minimal companion main/sub picker, conditional on verified data and rules. |
| P0 stable | Guest plus authenticated Cloud persistence, explicit migration, independent revision and safety guarantees. |
| P1 | Read-only immutable team links with privacy preview and revocation (target v0.4.1, subject to scope confirmation). |
| P1 | Deferred Sidekick functionality if data is not ready; source-backed limited capability tags/insights. |
| P2 | Condition evaluation, alternatives, personalized recommendations once evidence and coverage support them. |
| Future | Damage simulation, equipment/Grasta modeling, battle rotations, boss-specific rules, community publishing. |

Use prerelease checkpoints (e.g. 0.4.0-rc.1 guest editor, rc.2 cloud editor); stable 0.4.0 only after agreed scope and safety checks. No need for many public deploys or repeated broad architecture audits. Cloud and recovery safeguards are not optional for new account-owned data. Keep design mobile-first and accessible; include both themes and realistic data density. Use existing crest fallbacks rather than unlicensed art.

## 11. Architecture constraints from existing Cloud Foundation

No implementation decisions are authorized by this discovery. Preserve stable form IDs, ordered nullable positions, separate companion references, and independent team revisions. Team-specific notes/intent are not mutations to the collection. Prefer feature-specific schema and use established Zustand/TanStack Query/Neon/Drizzle/Zod boundaries. Cloud identity comes from verified sessions, not a client-supplied owner ID. When adding account-owned data, explicitly extend RLS, least privilege, account deletion, backup/restore, recovery and regression coverage. Reuse safe queue and uncertain-write reconciliation patterns; no destructive stale overwrite. Explicit guest-to-cloud import preserves the source. Future team shares should minimize private fields, use immutable typed snapshots and existing revocation guarantees. Do not implement generic combat rules or a new abstraction platform solely for hypothetical future features.

## 12. Validation matrix before final visual direction

| Check | Suggested evidence | Gate |
|---|---|---|
| Standard 4+2 and partial party | Current global client screenshots or reliable current guide | Verify formation layout. |
| NS/AS/ES within identity; original + AC; AC and AC AS | Representative same/different identity attempts in client, catalog mapping | Before enforcing hard conflicts. |
| Sidekick main/sub, swap, sub Aura, partner independence | Current client + official/secondary evidence | Before committing functional Sidekick scope. |
| Sidekick distinct forms/ownership/unlock rules | Specific current examples and source-backed roster | Before picker implementation. |
| Position-dependent examples | Recheck exact skill text, timing and condition | Support ordering and later insights; not automatic validators yet. |
| Light/Shadow unknown vs zero, identity points, mixed alignment | Source review + synthetic examples | Before summary implementation. |
| Purpose-driven real teams | Multiple independent examples across farming, dungeons and bosses | Validate UX, flexible positions and notes. |
| Current in-game planning features | Client inspection of presets, loadouts, sharing | Validate differentiation instead of assuming old limitations. |
| Catalog freshness | Compare 3.18.0 notices against current JSON and verify source coverage | Report delta, no speculative completeness. |
| Data rights and source access | Terms/permission assessment; no scraping around restrictions | Before bulk ingestion or artwork use. |

The product owner can provide screenshots or run small in-game checks if needed. Record exactly what was checked, platform, version, date and result. If the current client is unavailable, explicitly document that limitation and use warnings/defer hard rules rather than inventing certainty. Only essential gaps should block design; advanced combat intelligence can stay deferred.

## 13. Handoff to Codex

Keep this document as independent evidence. Review it against `docs/team-builder-brief.md`; preserve disagreements and provenance. Return a concise reconciliation: accepted findings, corrections, unresolved mechanics, evidence quality, catalog readiness, and product decisions. In particular distinguish verified 4+2+2 structure from unverified companion roster/constraints; documented positional examples from a universal rule engine; actual metadata from inferred combat behavior. Verify the current client where possible, without claiming to have operated it if unavailable. Research data-source permission and identify the smallest meaningful verified enrichment. Do not implement or deploy yet. Update the product brief only with supported facts and explicitly label scope proposals awaiting owner approval. Keep the design checkpoint on hold until the essential domain questions have been reviewed.

## Sources

Official sources are preferred for rules; secondary sources and user-contributed builds provide evidence and examples, not authoritative completeness. Links below are original locations, with findings paraphrased in this review.

- **S01** Standard party mechanics: [Gacha.gg battle mechanics](https://www.gacha.gg/another-eden/battle-mechanics) (also cited in original discovery; recheck current page and restrictions).
- **S02** Community walkthrough: [Steam discussion](https://steamcommunity.com/app/1252600/discussions/0/4652759797630710214/) (historical); [beginner formation guide](https://gamepretty.com/another-eden-team-guide-for-new-players/) (historical).
- **S03** WFS: [What is Another Style?](https://wfs-another-eden-global.zendesk.com/hc/en-us/articles/7583905597455-What-is-Another-Style).
- **S04** [Steam discussion on original and Another Style](https://steamcommunity.com/app/1252600/discussions/0/4329623982979580144/) (historical).
- **S05** [GameFAQs party setup discussion](https://gamefaqs.gamespot.com/boards/314164-another-eden/80146694?page=1) (community).
- **S06** [Reddit Alter identity examples](https://www.reddit.com/r/AnotherEdenGlobal/comments/13pkeog/) (community, 2023).
- **S07** WFS: [Part 3 official introduction](https://en.another-eden.jp/3.0/).
- **S08** Altema: [Sidekick guide](https://altema.jp/anaden/body) (last updated May 23, 2025); [2022 livestream coverage](https://altema.jp/anaden/maturi2022aki); [Aura reference](https://altema.jp/anaden/aura).
- **S09** Altema: [Zone reference](https://altema.jp/anaden/zone).
- **S10** Gacha.gg: [Elements, weaknesses and stats](https://www.gacha.gg/another-eden/mechanics).
- **S11** Gacha.gg: [Elseal AS](https://www.gacha.gg/another-eden/characters/elseal-as).
- **S12** Gacha.gg: [Aldo](https://www.gacha.gg/another-eden/characters/aldo).
- **S13** Gacha.gg: [Meryt](https://www.gacha.gg/another-eden/characters/meryt).
- **S14** Altema: [Entrana dungeon guide](https://altema.jp/anaden/enntorana), especially the farming example and reward thresholds.
- **S15** Altema: [SD-148 guide and community builds](https://altema.jp/anaden/sd148).
- **S16** Altema: [Ogre Bane and Night Sparrow guide](https://altema.jp/anaden/ogayosuzume).
- **S17** Altema: [Another Dungeon farming guide](https://altema.jp/anaden/yokubukakimono).
- **S18** Gacha.gg: [Senya AS](https://www.gacha.gg/another-eden/characters/senya-as).
- **S19** WFS: [How do Light and Shadow points work?](https://wfs-another-eden-global.zendesk.com/hc/en-us/articles/7583934435983-How-do-Light-and-Shadow-points-work).
- **S20** Gacha.gg: [Progression](https://www.gacha.gg/another-eden/progression); [community historical threshold discussion](https://www.reddit.com/r/AnotherEdenGlobal/comments/jlqz8p/).
- **S21** [Another Tier](https://anothertier.com/) (candidate strategic reference from initial discovery; verify current taxonomy, accessibility and reuse rights before relying on it).
- **S22** [Official Steam announcement: version 3.18.0](https://store.steampowered.com/news/app/1252600/view/668383840418398259), December 3, 2026.
- **S23** [Version 3.18.0 press announcement](https://www.gamespress.com/ja-JP/Another-Eden-The-Cat-Beyond-Time-and-Space-Releases-Version-3180-on-De), December 3, 2026.
- Further ecosystem discovery leads: [AE Check](https://github.com/BeaverHouse/aecheck-front), [Altema character list](https://altema.jp/anaden/charalist-2), [Encounter Simulator](https://ae-encounter-sim.github.io/), [community subreddit](https://www.reddit.com/r/AnotherEdenGlobal/). These are leads from the original spike, not a new comprehensive competitive audit.
