# Strategy Requests — P8-A strategy editor and reader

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

## P8-B integration handoff (not implemented here)

**Formation changes and selected actors.** `step.actors` stores formation slots (0–5), not characters. Placing, replacing, removing or moving characters in P7's formation therefore changes who a slot refers to without touching the guidance, as the P1 contract intends ("the slot can change"). Rebuild `actors` from the live formation on every render: `{ slot, name, portrait, element }` for a filled slot and `{ slot, empty: true }` for an empty one. Do not rewrite steps when the formation changes. A selection on a slot that became empty stays visible in the editor as "Slot N · empty", so the author can clear it. The reader omits it, and a step left with nothing to show is hidden. If P8-B ever adds "swap two slots", that action, and only that one, should remap the slot numbers in steps.

**Empty and unknown slots.** A slot is empty when its formation position has no character. It is unknown when the formation references a form that is not in the current snapshot index (P7 marks it stale) or not in the catalog. Pass an unknown slot as filled, with whatever name P7 already shows (or none: the chip falls back to "Slot N"). Pass no portrait unless P7 has one. Never mark it empty, because the author chose a character there. Leave the stale-character decision to P7's existing snapshot rules.

**Existing guidance and videos when editing.** P7's `Draft.kept.guidance` and `kept.videos` already carry the loaded envelope's content untouched. In P8-B they become editable: `PhaseEditor`'s `phases` and `onChange` read and write `kept.guidance.phases`, and `VideoAttachmentsEditor` reads and writes `kept.videos`. Key both editors by proposal id + revision, so a reload or a conflict refresh starts clean. Absent guidance means `phases = []`. Write `guidance` back only if it has at least one phase after normalization, otherwise omit it (a quick contribution). The unit tests cover editing any field so that every other phase, step and field is preserved. Keep the P7 "kept" notice for anything the editor still does not edit (purpose, intents, notes).

**Draft persistence.** P7's stored draft (`builder/storage.ts`) holds only catalog ids and the author's own text, never the requester's snapshot, a link capability, a session or credentials. Today it reads guidance and videos back from the server. To persist authored guidance locally, P8-B adds optional `guidance` and `videos` fields to `storedSchema`:

- They hold authored content only.
- Validate them on read with the P1 shapes, in a lenient draft form that allows empty steps. On failure, drop just those fields, not the whole draft.
- Keep them within the same limits and draft lifetime, under the same per-account, per-scope key.
- Never store the editor's validity, a typed link, invalid start text, the formation `actors` list, portraits or snapshot data.

`clearAccountDrafts` on sign-out removes them with the rest.

**Invalid editor state and explicit submission.** Send only on an explicit action (the existing Send / Save changes button), never on blur, autosave or navigation. Before building the command:

1. Block if the video validity is not `valid`, as described above.
2. Run `normalizeProposalDraft`, which drops empty steps (the only automatic removal), then the strict schema. Show any remaining error next to the editor; do not silently trim.

Steps the person left empty are dropped without a prompt, as the step card already says.

**Account lifecycle and the corrected P7 command lifecycle.** The guidance and video state is part of the draft, so it follows P7's rules:

- Drafts are keyed by account.
- An account switch or sign-out unmounts the builder (new `key`) and clears that account's drafts on an explicit sign-out.
- A command is claimed per account and per workflow (`kind:proposalId`) before its first await. An unknown outcome keeps the command and its exact bytes for a retry.

The P8-B consequences:

- Build the envelope bytes once per attempt.
- While a command is unresolved, disable `PhaseEditor` and `VideoAttachmentsEditor` (`disabled`), so a retry cannot send different content under the same command identity.
- Re-enable them only on a definite answer or after reconciliation.
- A late answer for another account or workflow must not overwrite the editors' state.
- After a successful edit, reload with the new revision as the editor `key`.

Out of scope (P9): requester review, unread and hidden states, Save to my teams. `new-request.tsx` stays unchanged; P8 does not need to reuse the video editor there.

## Verification

- Unit: `tests/strategy-requests-p8-guidance.test.ts` (numbering, Same turn, empty-step drop through the P1 normalizer, actor selection, summary, long-strategy edit preserves every other step, video add/note/start/remove/move) plus the existing guidance, schema and isolation suites.
- Browser: `UI_LAB_WIDTHS=320,1280 node tests/browser/run-strategy-ui-lab.mjs <port>` in this worktree. The foundation checks were updated to the refined names and numbering; the width matrix is configurable (default stays 320/390/768/1440) and this increment ran 320 and 1280 only. New P8 checks: Same turn, section open/close with preserved phase state, portraits, selected empty slot, reader summary, video editing by keyboard and pointer, no third-party requests. Screenshots in `.playwright-cli/ui-foundation/review/p8-*.png` (not committed).
- Result at `66e7f21` (Chromium, 320 and 1280 px, light and dark): 520 checks passed and 2 failed. Both failures were the existing `VideoCard` F29-1 checks "Play after return is a new explicit request" and "third explicit Play", which also failed on the untouched baseline `b1367d4` (672 passed, the same 2 failed).
- F39-2 harness fix: those assertions waited only for the iframe and then read the request count right away. Now, after every explicit Play whose request count is asserted, the run waits for the embed response itself, which exists only once the route handler has recorded the request, and then for the iframe. A Play that makes no request now fails with a timeout. All consent, iframe removal, request-count and no-auto-play assertions are unchanged, and `VideoCard` is not changed. Use `UI_LAB_ONLY=<sections>` to run only some sections.
- F39 focused run (`UI_LAB_ONLY=consent,video,video-edit`): 66 passed, 0 failed, including the F29-1 checks and the new F39-1 validity checks (a typed but unadded link, an invalid start reported as `invalidStarts: [2]`, and both resolving). The layout matrix, keyboard, grouping and expansion sections were not rerun: the code they exercise is unchanged since `66e7f21`.
- Not verified here: integration in the real builder and reader routes, real catalog portraits, Safari/iOS/Android, screen readers.
