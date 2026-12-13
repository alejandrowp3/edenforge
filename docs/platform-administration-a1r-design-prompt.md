# EdenForge A1-R — standalone prompt for Claude Design

Status: 2026-12-13. Derived from `platform-administration-a1r-plan.md` section 10. Paste everything below the line into Claude Design as it is. It asks for design directions only. Nothing is to be implemented until the owner has reviewed the directions and the technical prerequisites in the plan (section 12) are established.

---

## What I need

Three clearly different visual directions for one screen: a private, read-only **Administration overview** for EdenForge. I will choose one direction, or parts of several, before anything is built. Please do not converge them: each should make a different trade-off that I can see at a glance.

EdenForge is a free, fan-made companion for the game Another Eden. Players record their collection, build teams and share them. It is run by one person, who is the only user of this screen. The overview shows a handful of whole-installation counts so the owner can see how a public beta is going. It is not a moderation tool. It has no actions.

## The three directions

**A. Compact operator dashboard.** Dense and quiet. Everything on one desktop screen without scrolling. Small type steps, tight rows, numbers aligned for comparison. Closest in spirit to a terminal status page, but in EdenForge's own type and colour.

**B. Codex-inspired administration.** The same visual language as the player app, "The Traveller's Codex": parchment and night-navy surfaces, a serif heading voice, gold used only as a hairline or small ornament. It should feel like a back page of the same book, calmer than the player app. No artwork, no elemental colour stages, no particles.

**C. Data-first, for daily use.** Built around the one question the owner asks every morning: "what changed since yesterday?" The registration chart and the newest figures lead; slow-moving totals recede. Optimised for a ten-second read on a phone and a longer look on a desktop.

For each direction, say in two or three sentences what it prioritises and what it gives up.

## Fixed constraints for all three

- **Design system.** Use the existing EdenForge Design System 2.0 only. Semantic tokens: surfaces `canvas`, `sunken`, `surface`, `raised`; text `text`, `text-2`, `text-3`; lines `border`; accent `gold-ink`; teal for positive state. Type steps `eyebrow`, `h1`, `h2`, `body`, `small`. Typefaces: Marcellus for headings and large figures (one weight only, never bold or italic) and Source Sans 3 for everything else. No new colour, radius, shadow or typeface.
- **Themes.** Light (parchment) and dark (night-navy) for every screen and state.
- **Existing components** where they fit: `Button`, `InlineNotice`, `Badge`, `SegmentedControl`, `ProgressBar`, the native dialog.
- **Avoid:** a generic SaaS-template look; gradients that carry no meaning; large rounded cards around every number; decorative or generated illustration; emoji; stock dashboard clichés such as trend arrows on figures that have no trend.
- **Read-only.** No button, switch, menu or form that changes anything. The only controls are Refresh (reloads the page), the 7 or 30 day toggle on the chart, a theme control, and "Back to EdenForge".
- **Only what can be measured.** Do not show or imply active users, sessions, visits, page views, retention, growth rate, conversion or traffic. There is no such data. "Registered users" must never be labelled or styled as "active".
- **Synthetic data only.** Use the numbers below. No real names, emails or account identifiers anywhere, including placeholder avatars with names.

## Content

A separate shell from the player app:

- Context label "Administration", the signed-in account's display name (use "Owner"), one destination, "Overview", with room for five later ones shown as not yet available: Users, Public content and links, Reports, Controls, Audit.
- Theme control and "Back to EdenForge".

The overview, in this priority order:

1. Registered users
2. New registrations today
3. Registrations over the last 7 and 30 days, as one chart of new registrations per UTC day with a 7 or 30 day toggle. One series. Days before the first registration are absent, not zero. Provide an accessible table alternative.
4. Accounts using Cloud collections
5. Cloud teams, and accounts with at least one team
6. Published links: Collection links and Team links, each as active, revoked, expired; and a total of active public links
7. Strategy Requests: open, closed, expired
8. Proposals
9. Infrastructure: database size, and plain links out to the Neon and Vercel consoles

Every figure needs a plain-language definition and its source, inline or behind a disclosure. Example: "Registered users: accounts that exist with the sign-in provider. Not a measure of activity."

Freshness: "As of 14:02 UTC" on the page. No live updating.

## States to design, in each direction

- **Loaded**, with the synthetic data.
- **Loading.** Skeleton placeholders in the shape of the content. No spinner over content. Safe with reduced motion.
- **Empty.** A new installation: zeros and an empty chart with one sentence. No illustration.
- **Unavailable metric.** One figure could not be computed: it reads "Unavailable" with a short reason and is visibly different from 0. Show the variant where the registration figures and chart are unavailable and everything else loads.
- **Error.** The overview could not be loaded; nothing was changed; Retry.
- **Unauthorized.** Two cases. Not signed in: a sign-in prompt. Signed in without administrator authority: the standard not-found page, identical to any unknown address, with no hint that an administration area exists.

## Layouts

Desktop 1280 and 1600 px, tablet 768 px, mobile 390 px. On mobile nothing scrolls horizontally and the first screen answers "how many registered, how many today". A sidebar from 1024 px and a compact top bar below it is the expected pattern, but a direction may argue for something else.

## Accessibility

Keyboard reachable in reading order, visible focus, no meaning carried by colour alone, tabular figures for numbers, the refresh result announced, reduced motion respected, text contrast at WCAG AA in both themes.

## Synthetic data

| Figure                           | Value                              |
| -------------------------------- | ---------------------------------- |
| Registered users                 | 1,284                              |
| New today                        | 17                                 |
| Last 7 days                      | 212                                |
| Last 30 days                     | 1,031                              |
| Accounts using Cloud collections | 866                                |
| Cloud teams                      | 2,140 across 512 accounts          |
| Collection links                 | 301 active, 44 revoked, 97 expired |
| Team links                       | 188 active, 21 revoked, 36 expired |
| Active public links              | 553 (301 + 188 + 64 open requests) |
| Strategy Requests                | 64 open, 119 closed, 208 expired   |
| Proposals                        | 733                                |
| Database size                    | 41 MB                              |

For the chart, invent a plausible daily series for 30 days that sums to 1,031, with the first registration 26 days ago so that four days are absent.

## What to deliver

For each of A, B and C: the loaded overview at 1280 px and 390 px in both themes; the 768 px and 1600 px layouts in one theme; and the loading, empty, unavailable-metric, error and two unauthorized states at one size. Then a short comparison of the three, and which you would choose for a single owner checking in once a day, with your reason.

## Out of scope

Users, content, links, reports, controls, audit, sanctions, notifications, settings, any onboarding, and anything that writes.
