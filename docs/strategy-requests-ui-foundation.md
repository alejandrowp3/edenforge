# Strategy Requests — UI foundation (components ahead of P6 and P8)

Reusable components delivered in parallel with P2a/P2b. They are **not** P6 or P8: no route, API, persistence or CSP change, and Strategy Requests stays disabled. Visual identity is the approved Traveller's Codex, built from existing tokens, `Button`/`IconButton`/`FilterChip` and Lucide icons. The original design handoff package is not available locally, so no exact visual parity with it is claimed; the components follow `docs/strategy-requests-design-evidence.md` and the design system.

> **Superseded in part by P8-A** (`docs/strategy-requests-p8.md`): the components were aligned with the approved prototype. Steps are now numbered across the whole strategy (not per phase), control names use that number ("Move step 5 up"), the editor offers only filled formation slots plus a still-selected empty one, and `ActorChip`, `StrategySection` and `VideoAttachmentsEditor` were added. The rest of this document still applies.

## Components

- **`VideoCard`** (`src/features/strategy-requests/video-card.tsx`, `video-embed.ts`). `video: unknown` is re-validated with the P1 `videoSchema`; an invalid reference renders an "unavailable" card with no link. Optional `label`. D-S2-1 exactly: the iframe exists only after Play, `referrerpolicy="origin"`, the approved `sandbox`, `allow="fullscreen"`, `loading="lazy"`, no autoplay, `src` carries only `start`, the external link and the third-party disclosure are always visible, the iframe is removed on Close and on unmount, and focus returns to Play.
  - **Consent is per video.** Playback is authorized for one `id` + `start`. Changing either, or becoming invalid, removes the iframe during render and requires a new explicit Play; returning to an earlier video does not resume it. A note-only change keeps the iframe. If focus was inside the player controls when consent is revoked, it returns to Play.
- **`PhaseEditor`** (`guidance/phase-editor.tsx`). Controlled: `phases: Phase[]`, `onChange(phases)`, `actors: {slot, name?, empty?}[]`, `disabled`. Starts **collapsed**. Add, remove and reorder phases and steps, expand and collapse, counters, limit messages and focus restoration. A selection on an empty slot is kept and labelled "Slot N · empty".
- **`StepEditor`** (`guidance/step-editor.tsx`). One step: optional turn (1–99), text (≤400), actor chips for slots 1–6, Another Force. Order is position, never turn.
- **`PhaseList`** (`guidance/phase-list.tsx`). Read-only: sticky phase headers (`--sr-sticky-top` sets the offset), steps numbered by position within the phase, **consecutive steps that share a turn drawn as one turn group** (a turn that returns after a different step is a new group), actors on empty formation slots omitted (a step left with nothing to show is dropped and numbering stays consecutive), Another Force edge, Expand all and Collapse all.
- **`AnotherForceMarker`**, **`operations.ts`** (pure functions over the P1 `Phase`/`Step` types, which are inferred from `phaseSchema`/`stepSchema`; no second domain model). Limits enforced: 6 phases, 20 steps per phase, 40 in total, 60 and 400 characters, turns 1–99, unique ordered actor slots.

### Empty slots

`ActorOption.empty: true` marks a formation slot with no character. The reader omits actors on such slots; when a formation is supplied, a slot it does not list is treated as empty too. With no formation (`actors` omitted) every actor is shown as "Slot N". Nothing is removed from the draft: the editor keeps the selection.

### Identity and reset contract

Phases, steps and their controls use **positional React keys**. That is sufficient because every field is controlled from the `phases` prop; the only state outside it is the open/closed flag of each phase, kept positionally and moved with the phase on reorder, add and remove (`operations.ts`: `moveOpen`, `removeOpen`, `addOpen`; a missing entry means collapsed). Focus is restored explicitly after reorder, add and remove. No identifier is added to the P1 contract.

- An **externally updated** `phases` value (same component instance) keeps the open phases by position and shows the new content.
- To load a **different proposal**, give `PhaseEditor`/`PhaseList` a new React `key` (for example the proposal id and revision). The new instance starts collapsed with no stale state.

## Integration points

- **P6:** render `<VideoCard video={v} label="Video 2" />` for each stored reference in the public view, and `PhaseList` for the read-only strategy. Still P6 work: route-scoped CSP (`frame-src https://www.youtube-nocookie.com`, report-only then enforced), the `www.youtube-nocookie.com` parser correction (§22.2 item 9), and the rest of §22.2.
- **P7/P8:** `PhaseEditor` takes the guidance from the draft reducer and returns the next `Phase[]`; run `normalizeProposalDraft` before validation (empty steps are dropped there). Build `actors` from the formation (`slot`, display `name`, `empty`). Adding and validating video references in an editor is not part of this increment.
- Text is English literals, like the rest of the app today.

## Verification

- Unit: `tests/strategy-requests-guidance.test.ts` (operations, turn groups, empty slots, expansion state), `tests/strategy-requests-video-card.test.ts` (including the Error 153 source guard), `tests/strategy-requests-ui-isolation.test.ts` (the lab is not in the route tree or imported by the app).
- Browser: `node tests/browser/run-strategy-ui-lab.mjs [port]`. The runner copies `tests/ui-lab/*.template` into the **git-ignored, generated** `src/app/ui-lab/strategy-requests` (with a marker file), starts `next dev` on a local port with `EDENFORGE_UI_LAB=1`, runs `tests/browser/strategy-ui-lab.mjs <origin>`, and in a `finally` stops the server it started and deletes the files it generated. It checks 12 scenarios × 320/390/768/1440 px × light/dark (editors with every phase open): no horizontal scroll or overflowing element, every control named, touch targets of at least 44 px below 1024 px (36 px from 1024 px), no console errors or failed requests, reduced motion, keyboard operation and focus, limits, VideoCard network and iframe attributes, video-change consent, turn grouping and numbering, empty slots, and reorder, removal, replacement and external-update behavior. Screenshots go to `.playwright-cli/ui-foundation/` (review set in `review/`); they are not committed.
- The harness blocks third-party requests. The exact embed URL is answered with a synthetic placeholder page and everything else off-machine is aborted, so no third-party frame is ever shown and no real playback happens.

## Isolation of the visual laboratory

The laboratory is test scaffolding, never application code. Layers, from outermost:

1. **Not tracked.** `src/app/ui-lab/` is git-ignored; only `tests/ui-lab/*.template` (not compiled by `tsc` or ESLint) is committed.
2. **Release build guard.** `pnpm build` runs `scripts/assert-no-ui-lab.mjs` first and fails if `src/app/ui-lab` exists, so an interrupted run cannot enter a normal release build.
3. **Production-proof page.** The generated page calls `notFound()` when `NODE_ENV === "production"` or when `EDENFORGE_UI_LAB` is not `1`, before anything is rendered. A production server answers 404 even if the files were left on disk and the switch is set. `node tests/browser/verify-ui-lab-production-gate.mjs` proves it with a real `next build` (guard bypassed on purpose) and `next start`.
4. **Scoped cleanup.** The runner deletes only the files it generated (and the two directories if they are then empty), stops only the server process it started, refuses a port that is already in use, and refuses a `src/app/ui-lab` that has files it did not generate.

Run both scripts **only in a dedicated worktree** (for example the PR's own worktree), never in a checkout where another `next dev`, `next build` or `next start` is running or where you have uncommitted work under `src/app`: `next dev` refuses a second server in the same directory, `verify-ui-lab-production-gate.mjs` replaces `.next`, and the generated route briefly exists in that tree. Executable tests: `tests/strategy-requests-ui-isolation.test.ts`.

## P8 integration considerations (deferred, not part of this increment)

Recorded from review; none is implemented here and none is a requirement of this PR:

- More compact step editing on mobile.
- Actor selection by character portrait instead of slot chips.
- Collapsible individual steps with readable summaries.
- Evaluate the Another Force presentation with real formations and the approved design handoff.

## Not verified here (remaining gates)

Chromium only. Real playback, the real route and its CSP and `Referrer-Policy`, navigation-away cleanup, Safari, iOS and Android, screen readers (VoiceOver, TalkBack, NVDA), unavailable and embedding-disabled videos on an HTTPS origin, and the other §22.2 items that need a real route remain P6 acceptance.
