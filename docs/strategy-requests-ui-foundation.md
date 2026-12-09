# Strategy Requests — UI foundation (components ahead of P6 and P8)

Reusable components delivered in parallel with P2a/P2b. They are **not** P6 or P8: no route, API, persistence or CSP change, and Strategy Requests stays disabled. Visual identity is the approved Traveller's Codex, built from existing tokens, `Button`/`IconButton`/`FilterChip` and Lucide icons.

## Components

- **`VideoCard`** (`src/features/strategy-requests/video-card.tsx`, `video-embed.ts`). `video: unknown` is re-validated with the P1 `videoSchema`; an invalid reference renders an "unavailable" card with no link. Optional `label`. D-S2-1 exactly: the iframe exists only after Play, `referrerpolicy="origin"`, the approved `sandbox`, `allow="fullscreen"`, `loading="lazy"`, no autoplay, `src` carries only `start`, the external link and the third-party disclosure are always visible, the iframe is removed on Close and on unmount, and focus returns to Play.
- **`PhaseEditor`** (`guidance/phase-editor.tsx`). Controlled: `phases: Phase[]`, `onChange(phases)`, `actors: {slot, name?}[]`, `disabled`. Add, remove and reorder phases and steps, expand and collapse (local state only), counters, limit messages and focus restoration. Persistence and drafts belong to the caller.
- **`StepEditor`** (`guidance/step-editor.tsx`). One step: optional turn (1–99), text (≤400), actor chips for slots 1–6, Another Force. Order is position, never turn, so several steps can share a turn.
- **`PhaseList`** (`guidance/phase-list.tsx`). Read-only: sticky phase headers (`--sr-sticky-top` sets the offset), numbered steps, turn labels, actor chips, Another Force edge, Expand all and Collapse all.
- **`AnotherForceMarker`** (`guidance/another-force-marker.tsx`). Text-labelled badge; `count` renders the phase-header form.
- **`operations.ts`** (`guidance/operations.ts`). Pure functions over the P1 `Phase`/`Step` types, which are inferred from `phaseSchema` and `stepSchema` (there is no second domain model). They enforce 6 phases, 20 steps per phase, 40 in total, 60 and 400 character caps, turns 1–99 and unique, ordered actor slots.

## Integration points

- **P6:** render `<VideoCard video={v} label="Video 2" />` for each stored reference in the public view, and `PhaseList` for the read-only strategy. Still P6 work: route-scoped CSP (`frame-src https://www.youtube-nocookie.com`, report-only then enforced), the `www.youtube-nocookie.com` parser correction (§22.2 item 9), and the rest of §22.2.
- **P7/P8:** `PhaseEditor` takes the guidance from the draft reducer and returns the next `Phase[]`; run `normalizeProposalDraft` before validation (empty steps are dropped there). Pass `actors` from the formation (slot index and character display name). Adding and validating video references in an editor is not part of this increment.
- Text is English literals, like the rest of the app today.

## Verification

- Unit: `tests/strategy-requests-guidance.test.ts` and `tests/strategy-requests-video-card.test.ts`, including an Error 153 source guard: the iframe cannot lose its attributes without failing a test.
- Browser: `tests/browser/strategy-ui-lab.mjs <origin>` against the lab route `/ui-lab/strategy-requests?scenario=<short|detailed|long|maximum|empty|none|video>&mode=<edit|read>`. The route answers 404 unless `EDENFORGE_UI_LAB=1` is set at request time, so it is inert in Production. Run `EDENFORGE_UI_LAB=1 pnpm dev --port 3410` and then the script. It checks 12 scenarios × 320/390/768/1440 px × light/dark: no horizontal scroll or overflowing element, every control named, touch targets of at least 44 px below 1024 px (36 px from 1024 px), no console errors or failed requests, reduced motion, keyboard operation and focus, limits, and the VideoCard network and iframe assertions. Screenshots go to `.playwright-cli/ui-foundation/` and are not committed.
- The harness blocks third-party requests: Play is observed as an attempted request to the exact embed URL and nothing else, so no real playback happens here.

## Not verified here (remaining gates)

Chromium only. Real playback, the real route and its CSP and `Referrer-Policy`, navigation-away cleanup, Safari, iOS and Android, screen readers (VoiceOver, TalkBack, NVDA), unavailable and embedding-disabled videos on an HTTPS origin, and the other §22.2 items that need a real route remain P6 acceptance. The lab imports `tests/fixtures`; it is harness code, not product code.
