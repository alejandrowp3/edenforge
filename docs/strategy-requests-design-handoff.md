# Strategy Requests — design handoff package

Status: product decisions D1–D16 approved; numeric limits provisional. Visual exploration uses **Claude Design**, not Claude Code artifacts. Design has not started and nothing is implemented. This file documents the package; the package itself is **not in Git** because it contains third-party artwork with unverified redistribution rights, screenshots and prototype files (see AGENTS.md: keep assets with unresolved rights outside Git).

## Package: `EdenForge-design-handoff.zip` (about 13 MB, 152 files)

| Folder                       | Source in this repository or how it was produced                                                                                                                                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `00-start-here/`             | README (index, rights notes, upload instructions) and the first message for Claude Design                                                                                                                                                                        |
| `01-product/`                | `strategy-requests-brief.md` (approved brief: decisions, interaction rules, journeys, screen and state inventory, video behavior, Character Build context) and `discovery-full.md` (this PR's discovery document)                                                |
| `02-design-system/`          | `docs/design-system.md`, `src/styles/` (tokens JSON, `tokens.css`, `theme.css`, `tailwind.css`), `src/lib/{motion,fx,fx-tokens,spring}.ts`, `src/components/{ui,codex,icon-paths.ts,dialog.tsx,app-shell.tsx}` and a quick guide                                 |
| `03-existing-app/`           | 15 screenshots of the running 2.0 app (guest mode, synthetic collection and fictional team; 1440×900 and 390×844; light and dark; Collection, Shared view, Team Builder, character picker), `team-builder-brief.md`, `cloud-team-builder-design.md`, and a guide |
| `04-prior-design-artifacts/` | The ignored `design-review/` folder: the approved Claude Design prototype, release screenshots, comparison and spike screenshots                                                                                                                                 |
| `05-data/`                   | 18-form catalog excerpt (remote source URLs removed), synthetic collection and team, fictional requests, proposals and video placeholders, and the Team, PublicTeam, Collection, share-privacy and Catalog schemas                                               |
| `06-artwork/`                | Thumbnail, card and artwork WebP for the same 18 forms, from the ignored `research/generated/portraits`                                                                                                                                                          |
| `07-brand/`                  | `public/brand`                                                                                                                                                                                                                                                   |

## Rebuilding

The screenshots come from `pnpm dev` with the ignored `research/generated` catalog and portraits present (the development-only local catalog route), a seeded guest collection and team in `localStorage` (`edenforge-collection`, `edenforge-guest-teams`) and the Playwright CLI, per AGENTS.md browser validation. No database, authentication or Production access is involved.

## Not included

Environment files, credentials, database or recovery documents, backup material, research data beyond the 18-form excerpt, application code beyond the reference sources, and any Production detail.

## Open items for the owner

1. Upload the zip to a Claude Design project (private).
2. Confirm that using the artwork inside that project is acceptable; rights of third parties remain unverified.
3. Select a design direction; only then does the PR leave Draft and implementation planning continue.

## Refined baseline (selected)

The refined prototype in artifact `7f42380e-13dc-4881-ad0c-07434aab5bd7` is the design baseline, pending Alejandro's final visual confirmation. Hashes, evidence and the technical plan: `docs/strategy-requests-technical-plan.md` §0 and `docs/strategy-requests-design-evidence.md`.
