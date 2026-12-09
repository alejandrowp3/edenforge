# Strategy Requests design evidence

Copy of the changelog shipped with the refined prototype (package hash and artifact version in `docs/strategy-requests-technical-plan.md` §0). Screenshots and artwork are not in Git.

# Strategy Requests — refinement round

Design prototype only. No application code, migrations, accounts, backend or Production access. All data is synthetic and every operation is simulated in memory. Share links use fictional tokens on the real `edenforge.app/r#r=` shape; they resolve nowhere.

Run it: `cd prototype && node serve.mjs`, then open http://127.0.0.1:4173/ (a local server is needed because the kit fetches JSON).

## What changed

1. **Contextual Team Builder**
   - Sticky formation strip (4 frontline + 2 reserve), Main and Sub Sidekick, then the roster, all before any text, guidance or video fields. On wide screens the roster sits beside the formation.
   - Replace by selecting a slot and picking another character. Remove from the slot context bar, by tapping the placed character in the roster, or "Clear team".
   - Roster is the requester's snapshot. Shared / Awakened / Not awakened / "Awakening unknown" / "Not shared as owned" are distinct. "All forms" shows forms outside the share with an explanation that it does not mean the requester lacks them.
   - Combat guidance stays collapsed until opened.
2. **Connected journeys.** One mock store drives every screen. Role selector: Requester, Contributor, Guest. Publish → open that exact request as Contributor → build and send → My contributions → Requester sees an unread proposal → review, save, hide, block → edit, withdraw, close. Requests are isolated from each other.
3. **Collection disclosure.** "Inspect the full snapshot" shows exactly what visitors see. Awakening, rarity and points toggles change the preview, the simulated public page and the contributor roster. Undisclosed values read "unknown", never "no" or zero. Refresh creates v+1 with changed forms and privacy settings, keeps proposals untouched, and marks proposals built on earlier versions.
4. **Strategy.** Phases are collapsible with a sticky header. Steps are numbered in order; turns are a separate rectangular label, and one turn can hold several steps and several acting characters. Another Force steps get a gold edge, tint and a count in the phase header. No combat engine. Character Build is a reserved note only.
5. **YouTube.** Click-to-load cards with description, start time (validated), loading, simulated inline player, unavailable state and an always-present external link. The simulated player is labelled "Prototype simulation" and never contacts YouTube. Save to my teams states that guidance and videos stay with the proposal.
6. **Lifecycle.** Close, reopen, expiry (simulated), extend, replace link (previous link shows the generic page), hide, restore, block (by contributor identity, listed with an Unblock action), withdraw, delete. Contributors see matching statuses without learning about hide or block. Guests are sent through a simulated sign-in before any write.
7. **Responsive.** 320 added to 1280, 820 and 390. Touch targets raised to 44px; long titles and aliases wrap; dialogs are inert behind, trap focus and restore it.

## Tested (Chromium via Playwright, local standalone build)

- 91 scripted checks across three journeys, all passing at the end of the round:
  - Requester creates a request: disclosure toggles, inspect snapshot, invalid and valid YouTube input, timestamp validation, publish, link.
  - Contributor opens that request, builds a team (place, replace, remove, scope switch, sidekicks, alias validation, guidance with same-turn steps and Another Force, video), sends, finds it in My contributions as Active.
  - Requester sees the unread proposal, opens it, reads formation, sidekicks, guidance and video, saves (explanatory dialog), hides and restores.
  - Edit loads and preserves formation, sidekicks, text, phases, actors, turn, Another Force and video, then updates the proposal for the requester, who sees it as updated with the previous alias.
  - Block by identity hides every proposal of that contributor, who sees a generic message, cannot edit and sees "Not shown"; Unblock restores.
  - Close, reopen, simulated expiry (no Reopen, Extend offered), extend, replace link, previous link, current link, closed public page without characters.
  - Guest: propose and workspace require sign-in; staying as guest keeps the page.
  - Refresh to v3 with changed privacy: proposals unchanged, earlier versions marked, public page and roster use v3, edit warns.
  - Video states: loading, simulated playback, unload, embed-unavailable fallback with link, blocked-embeds switch.
  - Reader: phases, ordered steps vs turn labels, Expand all, sticky header; withdraw and hide effects; Contributor/Requester isolation.
  - Keyboard: Enter opens a dialog, Tab and Shift+Tab stay inside, background is inert, Escape closes and returns focus to the trigger.
- Layout scan of 13 screens and dialogs × 4 widths (320, 390, 820, 1280) × light and dark = 104 combinations: no horizontal overflow, no element outside the frame, no interactive element under 44×44px (elements behind an open dialog are inert and were skipped). Includes the long-title request and the long-alias proposal.
- Reduced motion: with `prefers-reduced-motion` emulated, dialog, overlay and reader animations run at 1ms and the loading spinner stops.
- No console errors during any run.

## Not verified

- Inside the Claude artifact host (the published `.dc.html` wrapper). Only the standalone build was exercised.
- Firefox, Safari, real touch devices, screen readers.
- Contrast ratios were not measured; colors come from the existing semantic tokens.
- Dark-theme screens were scanned for layout, and only a few were looked at by eye. The 820px builder was scanned but not reviewed visually.
- Real YouTube embedding, real sign-in, real clipboard in an insecure context (copy falls back to a message).
- Artwork is partial in the prototype and several forms use a lettered fallback; the third-party artwork rights remain with the owner.
