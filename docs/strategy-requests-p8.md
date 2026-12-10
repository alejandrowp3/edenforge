# Strategy Requests — P8 strategy editor, reader and integration

Independent UI half of P8 (technical plan §P8), built while P7 lands the contextual builder in parallel. Everything here is in `src/features/strategy-requests/guidance/**`, controlled through props and callbacks, and not yet mounted by any route. No API, migration, persistence, CSP, builder, public page, workspace or contributor lifecycle change. Strategy Requests stays disabled.

Design reference: the approved prototype (technical plan §0, package `07-requests-refinement`, `source/app2.js` reader, `source/app3.js` builder, `source/style.css`). Behavior is reproduced, not prototype code.

## What already existed (UI Foundation, PR #29)

`PhaseEditor`, `StepEditor`, `PhaseList`, `PhaseHeader`, `AnotherForceMarker`, `operations.ts` (limits, add/remove/move, turn grouping, empty-slot rules, positional expansion state), `VideoCard`, the UI lab and its foundation browser checks. These are kept; their contracts (P1 `Phase`/`Step`, positional keys, new React `key` to load another proposal) are unchanged.

## What P8-A refined or added

| Area                 | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Step numbering       | Steps are numbered once across the whole strategy (phase 2 continues after phase 1), as in the prototype, in editor and reader. `stepOffsets`, `groupByTurn(steps, first)`. Reader numbering follows the visible steps so it stays consecutive.                                                                                                                                                                                                                                                      |
| `StepEditor`         | Approved step card: text first (placeholder, counter, empty-step note), then Turn + Another Force on one row, "Who acts (any number)", then Up / Down / **Same turn** / Remove. Control names use the strategy-wide number ("Move step 5 up").                                                                                                                                                                                                                                                       |
| Same-turn steps      | `insertStepSameTurn` adds an empty step right after, carrying the turn; focus goes to its text. A step that shares the previous step's turn shows "Same turn as step N" (also its turn field's description). Reader keeps the turn bar ("TURN 3" label and rule) over consecutive same-turn steps.                                                                                                                                                                                                   |
| `ActorChip` (new)    | Portrait pill (22 px avatar, element crest and initial without art or on image error) for the reader; toggle variant with `aria-pressed` for the editor. Accessible name includes the slot. `ActorOption` gains optional `portrait` and `element`.                                                                                                                                                                                                                                                   |
| Actor selection      | `selectableActors`: the editor offers formation slots that have a character (prototype), plus an empty slot only while the step still selects it ("Slot 6 · empty", dashed) so it can be cleared, never silently dropped. No formation supplied: all six slots. "Add characters to choose who acts." hint.                                                                                                                                                                                           |
| `PhaseEditor`        | Phase cards with the secondary header band, guidance hint, counters, Expand/Collapse all, title placeholder. A new phase starts with one empty step (prototype) unless the strategy is at 40 steps, and focus goes to its title.                                                                                                                                                                                                                                                                     |
| `PhaseList`          | Summary row (phases, steps, Another Force) with Expand/Collapse all; phase cards; Another Force steps on a gold edge with the Stellar Awakening tint and a text marker; actors as `ActorChip`; "(no text)" for an actor-only step.                                                                                                                                                                                                                                                                   |
| `PhaseHeader`        | Numbered square badge, title or "Phase N", "n steps · k Another Force", sticky (`--sr-sticky-top`), chevron.                                                                                                                                                                                                                                                                                                                                                                                         |
| `AnotherForceMarker` | Prototype pill (`sa-tint`, gold hairline, `sa-ink`, icon + text). Count form reads "2 Another Force".                                                                                                                                                                                                                                                                                                                                                                                                |
| `StrategySection`    | New disclosure for optional proposal parts: "Add combat guidance (optional)" closed, "Combat guidance" open, optional summary line; controlled or uncontrolled; panel stays mounted so editor state survives.                                                                                                                                                                                                                                                                                        |
| Video editing        | New `VideoAttachmentsEditor` + pure `video-operations.ts`: paste link + Add (Enter works), invalid / duplicate errors (`role="alert"`), limit message at 3, per video Description (≤200, blank stored as absent) and Starts at (`m:ss`/`h:mm:ss`, invalid text kept with an error and the stored value unchanged, normalized on blur), YouTube link, Remove; focus after add and remove. Nothing loads from YouTube in the editor. `video.ts` exports the existing start parser as `parseStartTime`. |

Contract and limits are unchanged: P1 `proposalEnvelopeSchema`, `videosSchema`, `normalizeProposalDraft` (empty steps dropped on send), 6 phases, 20 per phase, 40 total, 60/400 characters, turns 1–99, 6 actors, 3 videos.

Deliberate deviations from the prototype, kept from the foundation or required by scope: phases can be reordered (Move up/down) and collapsed in the editor; the phase title field sits in the open panel rather than in the header; the video editor shows fields, not the click-to-load player (the player stays in `VideoCard`, behind Play). Per-step collapse and compact summaries, listed as a foundation consideration, are not in the approved design and were not added.

## Video editor validity (F39-1)

`videos` (the value `onChange` delivers) is always valid for `videosSchema`, but it can differ from what the editor shows. `VideoAttachmentsEditor` reports the difference through `onValidityChange(validity)`, which is called on mount and on every change. The pure helper is `videoEditorValidity` in `video-operations.ts`.

```ts
type VideoEditorValidity = {
  valid: boolean; // send only while true
  invalidStarts: number[]; // 1-based videos whose "Starts at" shows text that does not parse
  pendingLink: boolean; // "Paste a YouTube link" holds text that was not added
};
```

- **Invalid start.** The field keeps the person's text with an error (`aria-invalid`), while `videos` keeps the previous valid `start`. The editor never commits the invalid text, and the parent must not submit the old value as if it were the shown one. While `invalidStarts` is not empty, the parent blocks the send, says which video needs a fix ("Fix the start time of video 2") and moves focus to `[aria-invalid="true"]` inside the editor. Removing that video, entering a valid time or clearing the field (meaning "from the beginning") resolves it.
- **Temporary link.** A typed link that was never added is not in `videos`. While `pendingLink` is true, the parent blocks the send and asks the person to press Add or clear the field. It does not add the link on its own, because the parser could reject it and the person has not confirmed it. At the 3-video limit the field is hidden and does not count.
- **On submission.** Send `videos` only when `valid` is true, then validate the whole envelope as usual (`normalizeProposalDraft`, `proposalEnvelopeSchema`). A start of 0 and a blank note are stored as absent, so the envelope stays schema-valid.
- **Switching proposals.** The typed link, start text and errors are local to the editor instance and are never persisted. To load another proposal (or a reloaded revision), give the editor a new React `key`, as with `PhaseEditor`. The new instance starts clean and reports `valid: true` for the loaded list on mount. Discarding a typed link or invalid start on a switch is intended: it was never part of the proposal.
- The schema, parser, limits and zero-network behavior are unchanged. The root element also carries `data-video-editor-valid` for tests.

## P8-B integration (implemented)

P8-B places the P8-A editors in P7's contribution builder: in a new proposal (`/r`) and in editing an existing one from My contributions. It also places the reader in the contribution detail. Both editors are optional sections below "Why this team?". Guidance opens on its own only when the proposal already has some. A team and an alias remain a complete proposal. Nothing in the API, the database or the P1 contracts changed.

**D-P8B-01: the editors stay editable while a command is out.** This replaces the earlier handoff rule that disabled `PhaseEditor` and `VideoAttachmentsEditor` while a command was unresolved. The builder follows P7 (F38-7):

- The draft and the submitted command are separate objects. A command keeps its identity and the exact bytes it was sent with. A retry replays those bytes and is never rebuilt from the draft.
- The author may keep editing everything: formation, guidance, phases, steps, actors, turn markers and videos. These edits belong to the local draft. They start no second command while the slot is held, and reconciliation never submits them.
- When the receipt arrives, the builder compares it with the latest draft (guidance and videos included), not with what was on screen when the send started. If they differ, the later changes are stored for the proposal at the confirmed revision, and the screen says so (`laterKept`). My contributions → Edit restores them. Publishing them takes an explicit save.

**Formation changes and guidance (gate A).** Steps refer to formation slots, never to characters, and nothing is ever remapped. The draft keeps `guidanceBase`: the formation each referenced slot held when the guidance was last reviewed.

- A slot keeps its reviewed character only while a step kept referring to it through a change. A slot a step names for the first time is taken as written for the formation as it is now. A slot no step names can never ask for a review.
- When a referenced slot holds another character, or nobody, every step on it is marked with what changed, keeping its original slot. Sending waits for "I’ve reviewed the guidance".
- Any later change to a referenced slot asks again. Putting the reviewed character back clears the mark by itself.
- Moves are a remove plus a pick, so a move marks steps on both slots. No swap operation was added.
- An empty slot reads "empty"; a form the catalog does not know stays a filled slot (`actorOptions` in `builder/present.ts`).
- The rule applies the same way to rebase, restoration, conflict recovery and reload:
  - `guidanceBase` is stored with the guidance, so a pending review survives a reload.
  - The review point belongs to the guidance it was stored with (F40-1). When the stored guidance is missing or malformed, the guidance restored from the server keeps its own base (the saved formation when editing, an empty formation for a new proposal); a review point stored for other guidance is never applied to it.
  - Stored guidance whose review point is missing or malformed restores with an unknown review point, so every step that names a slot, filled or empty, asks for review. Actor references are never rewritten.
  - Missing guidance (P7 entry) and an explicitly cleared strategy (`{ phases: [] }`) stay distinct: the second stays cleared.
  - The team review ("I’ve reviewed my team") and the guidance review are separate.

**Video validity at an explicit send (gate B).** The builder no longer relies on `onValidityChange` alone. `VideoAttachmentsEditor` takes a `handle` (`VideoEditorHandle`).

- `check(videos)` answers from refs that the input handlers write as the author types. A link typed, or a start time changed, in the same task as the click or the Enter press is therefore seen.
- An unadded link or an unparsable start stops the send. The message appears beside its field, and focus moves to it.
- A link is never added, and never dropped, on the author's behalf. A valid start time is already in the draft through `onChange`, so the validated list and the sent list are the same object.
- The envelope is then built from the latest draft through `normalizeProposalDraft` and the strict P1 schema. A guidance or video error is shown at its editor.
- A retry and a reconciliation never pass through this check: later invalid input can neither change nor block an attempt that is already out.

**Temporary input at receipt.** If the receipt arrives while the video editor holds an unadded link or a start that does not parse:

- The builder stores the outcome at once: later changes are kept at the confirmed revision, or the drafts are removed if nothing else changed. It then holds the switch to the confirmation.
- A notice says the earlier send was saved and that the typed input is not. Its Continue re-checks the editor and points at the field still to resolve.
- Send is visibly disabled while the notice is up, and the status line says the proposal is already saved and Continue is needed (F40-3).
- Every edit made meanwhile is stored at once against the confirmed revision, inside `edit()`, not after the 300 ms debounce that leaving the screen cancels (F40-2). Nothing is written once the screen or the account is gone.
- If this browser refuses that write, nothing claims the changes were kept: the screen holds with a notice that they could not be kept so the author can copy them, and the receipt then says they were not kept (`data-later-not-kept`).
- Leaving the screen loses only the typed text, which was never reported as saved.
- A send that finds an invalid field inside the collapsed Videos section opens it before focusing the field (F40-3).

**Draft persistence (gate C).** Guidance and video edits go through the builder's `edit()`, so the `latest` ref used by sends and receipts is always current. `storage.ts` adds three optional fields: `guidance` (in its draft form, so a step may still be empty), `videos`, and `guidanceBase`, which is written only together with guidance.

- A quick draft is stored exactly as P7 stored it, and P7 entries still restore.
- Each optional field is validated on its own. An invalid field is dropped without dropping the rest of the draft.
- A write counts as kept only when all of it was kept (F40-4). If authored guidance or videos fail their schema on the way in (for example a pasted video note with a control character, which P1 rejects), the rest of the draft is still written, but `writeDraft` returns false, so the receipt hold and the receipt never claim the later changes were kept. Leaving out an unknown review point is not a loss: it restores as a conservative review.
- The entry never holds validity flags, typed links, unparsed start text, actor lists, portraits, snapshot data, capabilities or credentials.
- Scope, the 30-day lifetime and account cleanup are unchanged.

**Reader.** The My contributions detail shows the guidance with `PhaseList` (actors read from the saved formation; actors on empty slots are omitted). Each video is a `VideoCard`, which loads nothing from YouTube until its own Play.

Not done here (P9 and later): requester review, unread and hidden states, Save to my teams. Individually collapsible steps were not added: the phase list already collapses by phase, and no long-strategy case needed more. `new-request.tsx` is unchanged.

**Deferred to the design and release review (not blocking R1):** compact sticky formation during long mobile strategies; individually collapsible steps; reader action-bar density at 320 px; duplicate team-name presentation; real catalog portraits and real-device validation.

## Verification

- Unit: `tests/strategy-requests-p8-guidance.test.ts` (numbering, Same turn, empty-step drop through the P1 normalizer, actor selection, summary, long-strategy edit preserves every other step, video add/note/start/remove/move) plus the existing guidance, schema and isolation suites.
- Browser: `UI_LAB_WIDTHS=320,1280 node tests/browser/run-strategy-ui-lab.mjs <port>` in this worktree. The foundation checks were updated to the refined names and numbering; the width matrix is configurable (default stays 320/390/768/1440) and this increment ran 320 and 1280 only. New P8 checks: Same turn, section open/close with preserved phase state, portraits, selected empty slot, reader summary, video editing by keyboard and pointer, no third-party requests. Screenshots in `.playwright-cli/ui-foundation/review/p8-*.png` (not committed).
- Result at `66e7f21` (Chromium, 320 and 1280 px, light and dark): 520 checks passed and 2 failed. Both failures were the existing `VideoCard` F29-1 checks "Play after return is a new explicit request" and "third explicit Play", which also failed on the untouched baseline `b1367d4` (672 passed, the same 2 failed).
- F39-2 harness fix: those assertions waited only for the iframe and then read the request count right away. Now, after every explicit Play whose request count is asserted, the run waits for the embed response itself, which exists only once the route handler has recorded the request, and then for the iframe. A Play that makes no request now fails with a timeout. All consent, iframe removal, request-count and no-auto-play assertions are unchanged, and `VideoCard` is not changed. Use `UI_LAB_ONLY=<sections>` to run only some sections.
- F39 focused run (`UI_LAB_ONLY=consent,video,video-edit`): 66 passed, 0 failed, including the F29-1 checks and the new F39-1 validity checks (a typed but unadded link, an invalid start reported as `invalidStarts: [2]`, and both resolving). The layout matrix, keyboard, grouping and expansion sections were not rerun: the code they exercise is unchanged since `66e7f21`.
- Not verified here: integration in the real builder and reader routes, real catalog portraits, Safari/iOS/Android, screen readers.
- P8-B unit: `tests/strategy-requests-p8b.test.ts` covers guidance and video edits through the reducer, sent normalization, the invalid-guidance and invalid-videos problems, gate A (replace, remove, move, acknowledge, invalidate, unreferenced slots, newly referenced slots, edit baseline), stored round trip, malformed optional fields, P7 entries and the conservative restore. Full suite: 293 passed.
- P8-B browser: the P8-B section of `tests/browser/strategy-contribution-journey.mjs` (`JOURNEY_ONLY=p8b` runs it alone, `JOURNEY_GREP=<label>` one scenario) uses the real `/r` and `/requests` routes of a production build, with the P7 fixtures. It covers create and send, edit preserving unrelated fields, formation changes against referenced slots, review and reload, video validity at button, keyboard and same-task sends, restore and malformed drafts, submit, revise, retry and reconcile with later edits, temporary input at receipt, rebase and recovery-generation gates, same-account navigation, A → B → A, the reader with explicit Play, and layouts at 320 (light), 390 and 1280 (dark). The layout checks include the pinned phase header below the formation strip and nothing drawing over the sticky bars; with the old `z-10` header both bar checks fail. Full run (P7 + P8-B): 447 passed, 0 failed. P8-A lab (`UI_LAB_ONLY=p8,video-edit,video,consent,grouping,expansion`, 320 and 1280): 117 passed after `F39-1: clearing the link resolves it` was made to wait for the effect-reported value (it failed once by reading it in the same tick, then passed in three isolated reruns). Screenshots in `.playwright-cli/p8b/screenshots/` (not committed).
