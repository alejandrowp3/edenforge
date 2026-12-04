# EdenForge Design System v1.0 (The Traveller's Codex)

Approved identity: parchment (light) and night-navy (dark) surfaces, gold as ornament and hairline only, teal for ownership, antique-gold stars for Stellar Awakening. The React components and semantic tokens are the source of truth for new work. Do not restart the design or copy the Claude Design prototype runtime.

## Tokens

- `src/styles/edenforge.tokens.json` is authoritative. `pnpm tokens:build` generates `src/styles/tokens.css` (`--ef-*`, `:root` light, `.dark` dark) and `src/styles/theme.css` (Tailwind `@theme inline` mappings). A test fails if they drift. Never hand-edit the generated files.
- `src/styles/tailwind.css` holds the type scale, breakpoints and utilities (`clip-bevel`, `pb-safe`, `font-numeric`).
- Use semantic classes: `bg-surface text-text border-border`, `text-gold-ink`, `bg-owned-tint text-owned-ink`, `text-el-fire`, `shadow-ef-2`, `rounded-md`, `duration-fast ease-out`. Small gold text is always `gold-ink`; `gold` is decorative.
- Themes: next-themes with `attribute="class"` (`.dark` on `<html>`). Preference key `theme` is unchanged. Do not add `data-theme`.

## Typography

Source Serif 4 and Source Sans 3 (SIL OFL 1.1) are self-hosted through `next/font/google` in `src/app/layout.tsx`. They are not the Another Eden game typefaces. Serif: brand, titles, character names, Alter alias (italic), section letters, statistics, the primary button, important dialogs. Sans: everything operable or dense. Use scale classes (`text-h1`, `text-name-md`, `text-meta`, `text-badge`, …). `src/lib/cn.ts` teaches tailwind-merge about them, so always compose classes with `cn`.

## Responsive

Base <640, `md` 640, `lg` 1024, `xl` 1280. Below `lg`: app bar, icon-only view switcher, density inside the Filters sheet, letter sheet. `lg`+: sidebar, 3-way view switcher, alphabet rail. `xl`: inline 280px filter panel; 640–1279 drawer; <640 bottom sheet. Touch targets are 44px (filter chips are 38px visually with an extended hit area). Respect `env(safe-area-inset-*)`.

## Components

- `src/components/ui/`: `Button` (one `primary` per view), `IconButton`, `SearchField`, `FilterChip`, `SegmentedControl`, `InlineNotice`, `ToastRegion`, `ProgressBar`, `Badge`.
- `src/components/dialog.tsx`: native `<dialog>` with `placement` center | bottom | right (dialog, bottom sheet, drawer).
- `src/components/codex/`: `FramedPortrait` (crest fallback), `OwnershipToggle`, `AwakeningToggle`, `StyleBadge`, `RarityStars`, `FormChip`, `FormCard`, `PortraitTile`, `CharacterRecord`, `CompletionSummary`, `ViewSwitcher`, `AlphabetRail`, `LetterSheet`. They are presentational; data and actions come from `src/features/collection/`.
- `src/components/brand/`: `Symbol`, `Lockup` (outlined wordmark). Static files are in `public/brand/` (narrow `.gitignore`/`.vercelignore` exceptions).
- Ownership and awakening are separate buttons with `aria-pressed` and full names; never nest buttons. Read-only snapshots use non-interactive `role="img"` chips.

## Product rules the UI keeps

Stable form and identity IDs; Alter identities are separate records. Awakening eligibility is tri-state (verified, verified unavailable, unknown); unknown stays editable and is never counted as verified. Unowning keeps rarity, points and awakening; awakening an unowned form registers it in the same change. Catalog ranks are shown as "Catalog", the player's rank as "Yours". Light/Shadow points are per identity. Registration changes return a `Change`; `undo` restores only the touched entries and refuses if they changed since. View and density live in `edenforge-view`, never in exports or shares.

## Motion

`src/lib/motion.ts` mirrors the token durations (80/140/200/280/380ms), easings and springs. CSS handles color and state; motion/react handles dialogs, sheets, toasts and confirmations. Transform and opacity only, nothing per-card; reduced motion removes movement and keeps short fades.

## Artwork

Only authorized portraits at `public/portraits/<form id>.webp` (see the importer and ignore files for how to approve each path). Never ship game art, fan art or invented portraits for real characters, never hotlink. The element-tinted crest is the permanent fallback. Future assets: 4:5, about 600×750, face in the upper third.
