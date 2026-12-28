# EdenForge Design System v2.0 (The Traveller's Codex)

Approved identity: parchment (light) and night-navy (dark) surfaces, gold as ornament and hairline only, teal for ownership, antique-gold stars for Stellar Awakening. The React components and semantic tokens are the source of truth for new work. Do not restart the design or copy the Claude Design prototype runtime.

## What 2.0 adds

The approved Visual Experience 2.0 evolves v1 in place: elemental **stages** (`.ef-stage`, `.ef-band`, `data-el`) behind transparent cut-outs, gilded frames for Stellar Awakened forms, the top-lit **canvas** (`.ef-canvas`: parchment glow in light, star field in dark), the full-screen Character Detail, medals, the formation band with elemental balance, and one motion layer. Dark surfaces use canvas #0F1C32, sunken #0B1628, surface #172A45, raised #20385A, secondary #14253E.

## Tokens

- `src/styles/edenforge.tokens.json` is authoritative. `pnpm tokens:build` generates `src/styles/tokens.css` (`--ef-*`, `:root` light, `.dark` dark) and `src/styles/theme.css` (Tailwind `@theme inline` mappings). A test fails if they drift. Never hand-edit the generated files.
- `src/styles/tailwind.css` holds the type scale, breakpoints and utilities (`pb-safe`, `font-numeric`).
- Use semantic classes: `bg-surface text-text border-border`, `text-gold-ink`, `bg-owned-tint text-owned-ink`, `text-el-fire`, `shadow-ef-2`, `rounded-md`, `duration-fast ease-out`. Small gold text is always `gold-ink`; `gold` is decorative.
- Themes: next-themes with `attribute="class"` (`.dark` on `<html>`). Preference key `theme` is unchanged. Do not add `data-theme`.

## Typography

Newsreader (serif) and Archivo (wide sans), both SIL OFL 1.1, are self-hosted through `next/font/google` in `src/app/layout.tsx`. They follow the roles the game gives its own two faces, but they are not the Another Eden game typefaces, which EdenForge has no permission to use. No other families are shipped. The outlined wordmark in `src/components/brand/` keeps its original drawing.

- **Newsreader** (`font-serif`) is what names something or can be pressed: headings, character names, buttons, chips, tabs, navigation, field labels. The base layer gives it to `h1`–`h6`, `button`, `label`, `legend` and `summary`, at weight 500. Use 600 for what is chosen or for a small label. No italic is shipped (`font-synthesis: none` is set).
- **Archivo** (`font-sans`, weights 400 to 600) is what is read or counted: descriptions, notices, metadata, badges, typed text and every figure. It is set slightly wide (`font-stretch` 104%, 112% from `lg`). A description inside a button or a label needs an explicit `font-sans`. Where a narrow column cuts it, use `font-stretch-normal` before a smaller size.
- `font-size-adjust` in the base layer evens the apparent size of the two faces, so the same px value reads alike in both. The CSS `font` shorthand resets it: write `font-family`, `font-size` and the rest as longhands.
- **Alter aliases** use Archivo Medium in `gold-ink`. Tokens: `alias` in `edenforge.tokens.json`.
- Functional sizes: body 15px, buttons and navigation 14–16px, labels 13.5–14px, metadata 13px, badges 11px minimum. Use the scale classes (`text-h1`, `text-name-md`, …) or the documented arbitrary px values, and always compose classes with `cn` (`src/lib/cn.ts`).

## Responsive

Breakpoints: base <640, `md` 640, `lg` 1024, `xl` 1280. Below `lg`: app bar, bottom navigation, icon-only view switcher, density inside the filter sheet, letter sheet. `lg`+: sidebar, three-way view switcher, alphabet rail. `xl`: inline 264px filter panel; 640–1279 drawer; <640 bottom sheet.

The collection uses the **Adaptive Wide-Screen Codex** composition: the filter panel and a flexible column (max 1800px) are centred together, and records fill the column in as many columns as fit (`recordColumns` in `screen.tsx`): compact records from 310px, comfortable records from 600px, always one column when the space is narrower. Records keep their own height (`items-start`). The column is a container (`@container`): from 760px of container width the heading and actions sit beside the progress summary. The summary uses four columns from 660px of its own content width. Compact Codex is the default density; stored explicit choices (compact, comfortable, grid) are kept.

## Shell and screens

`src/components/app-shell.tsx` is the approved shell: 232px sidebar from 1024px (brand + tagline, My Collection, a "Future reference" group, theme selector, save indicator), a 56px app bar plus bottom navigation below it, and one scrolling `main[data-scroller]`. Character Build (`src/features/preview/`) is a read-only preview with invented sample content. Team Builder (`/teams`, `src/features/team-builder/`) is the functional Guest increment: the Expedition Table formation editor, one panel beside the formation from 1280px (the roster while filling, then the selected character or Sidekick, otherwise the team's composition and purpose; a drawer from 640px, and below it a full-screen roster and bottom sheets), Sidekick medallions and library. On phones the library and the team's own actions sit behind the "My teams" button, so the formation comes first. Roles, notes, composition and purpose appear once the team has a character. It loads lazily from the route, reads ownership from the Guest collection without writing it, and keeps teams in the guest team store only. "Shared view" shows your own read-only snapshot; real share links open the same read-only screen.

## Components

- `src/components/ui/`: `Button` (one `primary` per view, framed variants share one shape after the game's buttons: the frame and star in `public/ui`, applied by `styles/buttons.css`; use `buttonClass` for links), `IconButton`, `SearchField`, `FilterChip` (`choiceClass` gives its look to any other option), `SegmentedControl` (`track` or `view`), `InlineNotice`, `ToastRegion`, `ProgressBar`, `Badge`.
- Controls have two looks. An **action** is a framed `Button`. A **choice**, a field or a small tool has the fine gold outline (`ef-field`), and what is chosen takes the primary face (`choiceClass(true)`). A dashed outline is an empty place or a state not recorded. Plain rounded borders are for cards that hold content, not for controls.
- `src/components/dialog.tsx`: native `<dialog>`; `auto` is a centred dialog from 640px and a bottom sheet below; `right` is the filter drawer.
- `src/components/codex/`: `PortraitArt` (crest fallback), `StyleBadge`, ownership and awakening controls, `RarityStars`, `FormChip`, `FormCard`, `PortraitTile`, `CharacterRecord`, `CompletionSummary`, `ViewSwitcher`, `LetterHeading`, `AlphabetRail`, `LetterSheet`. They are presentational; data and actions come from `src/features/collection/`.
- `src/components/icon-paths.ts`: the approved icon paths (elements, weapons, navigation, star).
- `src/components/brand/`: `Symbol`, `Lockup` (outlined wordmark). Static files are in `public/brand/` (narrow `.gitignore`/`.vercelignore` exceptions).
- Ownership and awakening are separate buttons with `aria-pressed` and full names; never nest buttons. Read-only snapshots use non-interactive `role="img"` chips and tiles.

## Visual review

`design-review/` is git-ignored. Keep the decoded Claude Design prototype there (`proto/`, served with `node design-review/serve.mjs`) and open `compare.html?w=390&theme=dark&view=grid&app=http://127.0.0.1:3000/` to compare it with the app side by side. The prototype contains private catalog research data; never copy it into `public/`.

## Product rules the UI keeps

Stable form and identity IDs; Alter identities are separate records. Awakening eligibility is tri-state (verified, verified unavailable, unknown); unknown stays editable and is never counted as verified. Unowning keeps rarity, points and awakening; awakening an unowned form registers it in the same change. Catalog ranks are shown as "Catalog", the player's rank as "Yours". Light/Shadow points are per identity. Registration changes return a `Change`; `undo` restores only the touched entries and refuses if they changed since. View and density live in `edenforge-view`, never in exports or shares.

## Motion

`src/lib/motion.ts` mirrors the token durations (80/140/200/280/380ms), easings and springs for motion/react (dialogs, sheets, toasts, the navigation marker and the public lineup). CSS handles color and state.

**Effects (2.0)** live in `src/lib/fx.ts` and are driven by `motion.curve` and `motion.fx` in `edenforge.tokens.json`: named springs (`settle`, `lift`, `seal`, `star`, `stamp`, `copy`) become `--ef-spring-<name>` / `-d` `linear()` easings in `tokens.css` and `curve("name")` at runtime (same function, `src/lib/spring.ts`); particle presets (`bursts.owned`, `awaken`, `tileStar`, `seat`, `publish`) and durations are generated into `src/lib/fx-tokens.ts`. Run `pnpm tokens:build` after editing them; a test keeps both in step and checks the 14 particle budget. Rules: transform and opacity only; never looping; particles are created on demand, capped at 14 alive at once and removed when finished; the effect layer is a top-layer popover so it shows over native modal dialogs; View Transitions (`transition()`) carry theme changes, the shared portrait between a tile and its detail, and are skipped when unsupported. Tiles, seats and the grid glide with FLIP (`grid-motion.ts`, `seat-motion.ts`) measured only for what is visible. Under `prefers-reduced-motion` movement, scale and particles are removed and state changes use short fades.

## Loading

Use `LoadingRegion`, `Bone` and `SealedRegion` from `src/components/ui/skeleton.tsx` (styles in `src/styles/skeleton.css`, tokens `skeleton` and `skeleton-sheen`). A placeholder is the page before its ink: everything that does not depend on the data is the real thing (headings, labels, frames, buttons, fields), and only what is still on its way is a bone. Real controls take `ef-waiting` (dimmed); the region is `inert` and `aria-hidden`, so none can be used or read, and a single `role="status"` message is announced. Bones: `line` is a text line (its box is the line box, its bar thins toward the end), `plate` is a portrait or a seat (lit from above, with the crest of a character without art engraved in gold), `outline` is a field or choice whose frame is known, `block` is anything else. Lower rows take `data-far` and fade into the page.

**It must match its screen.** Share the class names instead of copying numbers (`formCard` in `codex/forms.tsx`, `recordCard` in `codex/record.tsx`, the `ef-*` classes). When a screen's layout changes, change its `loading.tsx` in the same pull request and compare both at 390, 820 and 1440 px: nothing above the fold should move by more than a couple of pixels when the content arrives.

**Unknown shape: a sealed sheet.** Never imply data that is not known yet. Lists that may be empty, a request, a proposal and published links show `SealedRegion`: one sheet with its seal and the message, no rows. Where the answer is often one line (shared links, proposals), `slim` makes it a band as tall as a row. Shared links show `SharedViewSkeleton`, the same for every link, valid or not, until access is confirmed. Errors replace the placeholder; a placeholder never stands in for a failure.

**Which layout.** The server cannot know the saved view or whether this device has teams, so an inline script in the root layout writes two attributes on `<html>` before the first paint and CSS shows the matching variant, with the same markup on server and client: `data-ef-view` (the Collection's view, `src/features/collection/view-attribute.ts`; matched by `data-view`) and `data-ef-layout` (the layout each screen will open with, `src/lib/layout-hint.ts`; matched by `data-when`). A screen calls `rememberLayout` once it is ready. Only names of layouts are stored, never names, counts or content.

Motion: every line, block and plate carries the passing light (outlines do not), one `transform` sweep per bone on a child element (`.ef-sheen`), all together in the same direction (staggered delays kept the main thread busy every frame), first pass after 400ms (a fast load shows none), resting between passes and ending after twelve. A text line lights only its bar. This is the one looping animation in the system, and only while something is actually loading; there is no pulse. Reduced motion keeps the static material. Placeholders are replaced at once when content arrives, with no minimum display time.

## Artwork

Only authorized portraits at `public/portraits/<form id>.webp` (see the importer and ignore files for how to approve each path). Never ship game art, fan art or invented portraits for real characters, never hotlink. The element-tinted crest is the permanent fallback. Future assets: 4:5, about 600×750, face in the upper third.

**Publication decision (2026-12-08).** The project owner, Alejandro, explicitly authorized publishing the 325 existing character illustrations (975 WebP variants: thumbnail, card, artwork) in a public Vercel Blob store (`edenforge-artwork`), served through `NEXT_PUBLIC_ARTWORK_BASE_URL`. This is the owner's product decision. It is **not** a license from a third party: the images come from the Another Tier fan database (Cloudinary), the underlying game art belongs to its original rights holder, and no written redistribution permission exists. Each catalog portrait records this as `permission: "Owner-authorized publication 2026-12-08; third-party rights not verified"` and `credit: "Another Tier; original rights holder unverified"`. A rights-holder or platform takedown request is handled by setting `NEXT_PUBLIC_ARTWORK_DISABLED=true` (all) or `portrait.disabled` (one form), redeploying, and deleting the Blob objects. `scripts/artwork.ts` maps the private manifest onto the public catalog.

**Five more portraits (2026-12-26).** The owner authorized publishing the illustrations of asellus, gustave, mazrika-as, polka and rasz on the same terms: same source, same credit, no written redistribution permission. Their catalog portraits record `permission: "Owner-authorized publication 2026-12-26; third-party rights not verified"`. They are served only from `/art/`: they were not uploaded to the Blob store, so a build that uses the Blob address shows their crest. 330 forms now have artwork; darunis and erina keep the crest because the source has only their Another Style.

Authorized artwork can use a provider-neutral catalog `assetKey`, with `NEXT_PUBLIC_ARTWORK_BASE_URL` pointing to an HTTPS public asset origin. Set `disabled` on an individual catalog portrait or `NEXT_PUBLIC_ARTWORK_DISABLED=true` globally and redeploy to restore the crest fallback. Remove the object from storage as well when access must be revoked; cached copies may persist. These public build settings contain no secrets. Keep unlicensed images and their manifests under ignored `research/`; availability and attribution do not establish redistribution permission. The portrait importer writes thumbnail, card and artwork WebP variants without enlarging source pixels.

**Served by the site (2026-12-21).** Production CLI deployments pass `NEXT_PUBLIC_ARTWORK_BASE_URL=/art/` and copy the files into the deployment folder with `node scripts/stage-artwork.ts <portraits-dir> <icons-dir> <deploy-dir>`, so viewing them uses no Blob operations. The publication decision above is unchanged and the files stay out of Git. A build without them (Git, Preview) keeps the Blob address from the project variable. The deployment folder must stay under the 100 MB CLI upload limit of the Hobby plan.

**In-game icons (2026-12-21).** The owner authorized publishing 21 small icons (elements, weapons, accessories, Light and Shadow) under `icons/` in the same store. Source: images saved by the owner from the Another Eden Wiki "Characters" page; the game art belongs to its rights holder and no written redistribution permission exists. They render only when `NEXT_PUBLIC_GAME_ICONS=true`; unset it and redeploy to return to the drawn glyphs (`src/components/game-icon.tsx`), then delete the objects if access must be revoked. The files stay out of Git.

## Sharing and statistics

A share link and the Share sheet preview ("Preview what others will see") are built by the same `snapshotOf` (`share.ts`): owned forms, the rarity you recorded, optional awakenings and the Light/Shadow points of only the shared characters. The share dialog disables its option while a link is being created and discards a result that no longer matches the options. Stellar Awakening statistics (`stats.ts`) keep three populations apart: awakened on verified-eligible forms (against the verified total), awakened on forms with unconfirmed eligibility, and the total recorded. Unknown eligibility is never counted as available or unavailable.

Visit statistics (`src/features/usage`) are the only thing EdenForge counts. The browser sends an event name and a page from two fixed lists to `/api/usage`, which passes them to PostHog in cookieless mode; anything else is refused, so a new event needs its name in `event.ts` and in the Privacy page. A visit alone may be a robot or an app loading the link in advance; "page used" marks the first touch, click, wheel turn or key each time a page is opened. Count people by its unique visitors; someone who only reads is missing from it. PostHog's own script and a rewrite to its host are deliberately not used: the first reads text on the page, and the second would forward the session cookie.

## Performance notes

Per-control confirmation animations are CSS keyframes (`animate-ef-pop|seal|ring`), not motion components: hundreds of controls render at once. Records use `content-visibility`. There is no virtualization; measure before adding any.
