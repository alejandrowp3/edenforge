# Strategy Requests — requester UX backlog

Recorded after the founder's visual review of the 35 P5 screenshots. The visual
direction is accepted: the Traveller's Codex identity, the themes, the design
tokens, the typography and the shared components stay as they are. These are
refinements to pick up in a later increment, not a redesign, and none of them
blocked the P5 merge.

`docs/strategy-requests-design-handoff.md` remains the source of truth for final
visual acceptance.

| #     | Refinement                                                                                                                                                                                            |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UX-01 | Compact request cards at narrow mobile widths: a long title gets the full available width, and the proposal count moves below it when it has to.                                                      |
| UX-02 | Less vertical space in the creation form; consider collapsing the optional video section.                                                                                                             |
| UX-03 | Snapshot inspection built for a realistic collection of 200–350 forms: search, a result count and a compact presentation. The snapshot that was reviewed must still be published exactly as reviewed. |
| UX-04 | A stronger link-ready state: emphasise Copy link, and offer native sharing where the browser supports it.                                                                                             |
| UX-05 | Drop the duplicate Closed label from request cards.                                                                                                                                                   |
| UX-06 | Revisit the request detail layout once real proposal review arrives in P9.                                                                                                                            |

## How to evidence them

Use synthetic fixtures and the mocked UI lab (`tests/browser/run-requester-lab.mjs`).
No further Neon resources are needed for any of this.

The P5 screenshots isolate the workspace, so they do not establish full
application visual parity. When these refinements are integrated, capture the
real application shell as well: the desktop sidebar, the mobile navigation, the
account control and the Requests unread badge.
