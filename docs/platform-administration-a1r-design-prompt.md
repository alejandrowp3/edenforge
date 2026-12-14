# EdenForge A1-R — standalone prompt for Claude Design

Status: 2026-12-14. Derived from `platform-administration-a1r-plan.md` sections 10 and 13; colour and type values copied from `src/styles/edenforge.tokens.json`. Paste everything below the line into Claude Design as it is. It asks for design directions only. Updated with the owner's decisions of 2026-12-14. Nothing is implemented until the owner has chosen a direction.

---

## What I need

Three clearly different visual directions for one screen: a private, read-only **Administration overview** for EdenForge. I will choose one direction, or parts of several, before anything is built. Do not converge them: each should make a different trade-off that I can see at a glance.

EdenForge is a free, unofficial fan-made companion for the game Another Eden. Players record their collection, build teams and share them. It is run by one person, who is the only user of this screen. The overview shows a handful of whole-installation counts so the owner can see how a public beta is going. It is not a moderation tool. It has no actions.

## The three directions

**A. Compact operator dashboard.** Dense and quiet. Everything on one desktop screen without scrolling. Small type steps, tight rows, numbers aligned for comparison. Closest in spirit to a terminal status page, but in EdenForge's own type and colour.

**B. Codex-inspired administration.** The same visual language as the player app, "The Traveller's Codex": parchment and night-navy surfaces, a serif heading voice, gold used only as a hairline or small ornament. It should feel like a back page of the same book, calmer than the player app.

**C. Data-first, for daily use.** Built around the one question the owner asks every morning: "what changed since yesterday?" The registration chart and the newest figures lead; slow-moving totals recede. Optimised for a ten-second read on a phone and a longer look on a desktop. Only registrations have a daily history: do not invent day-over-day changes for any other figure.

For each direction, say in two or three sentences what it prioritises and what it gives up.

## Design system (use exactly this)

Name: EdenForge Design System 2.0. No new colour, radius, shadow or typeface.

| Token          | Light                | Dark                   | Use                                |
| -------------- | -------------------- | ---------------------- | ---------------------------------- |
| canvas         | #F1EADB              | #0F1C32                | page background                    |
| sunken         | #EAE1CD              | #0B1628                | sidebar, top bar                   |
| surface        | #FBF7EE              | #172A45                | panels, records                    |
| raised         | #FFFDF8              | #20385A                | dialogs, popovers                  |
| secondary      | #EFE6D3              | #14253E                | wells, segmented track, hover      |
| text           | #1F3047              | #F1EADB                | primary text, figures              |
| text-2         | #3F4E63              | #D5CDBD                | secondary text                     |
| text-3         | #5A6676              | #AEB7C4                | captions                           |
| border         | #DCCFB3              | #2B4366                | dividers (decorative)              |
| border-control | #8F7C55              | #6F84A8                | control boundaries                 |
| border-deco    | #947744              | #C9AE76                | gold hairline frames               |
| gold-ink       | #765D30              | #DCC48E                | eyebrows, links                    |
| owned          | #2F6F72              | #7FC6C9                | teal: positive state, chart series |
| warning        | #8A5A10              | #E8B866                | warning text                       |
| warning-tint   | rgba(138,90,16,0.10) | rgba(232,184,102,0.12) | warning notice                     |
| error          | #A1352B              | #F09A8E                | error text                         |
| error-tint     | rgba(161,53,43,0.09) | rgba(240,154,142,0.12) | error notice                       |
| focus          | #1F3047              | #E3CB8F                | 2 px focus ring, 2 px offset       |
| skeleton       | #E6DCC6              | #24395A                | loading blocks                     |

- **Typefaces:** Marcellus for headings and large figures (one weight: never bold or italic). Source Sans 3 (400, 500, 600) for everything else.
- **Type steps** (desktop / mobile, px): page title 34 / 26 serif; section heading 24 / 20 serif; statistic 36 / 28 serif, tabular lining figures; body 15; small 13; meta 12.5; eyebrow 11.5 / 11, uppercase, letter spacing 0.14em.
- **Shape:** radius 6, 8 or 12 px; 4 px spacing grid; minimum touch target 44 px; sidebar 232 px wide from 1024 px.
- **Components that already exist:** button (primary and secondary), inline notice, badge, segmented control, progress bar, native dialog.
- **Avoid:** a generic SaaS-template look; gradients that carry no meaning; large rounded cards around every number; artwork, elemental colour stages and particles; decorative or generated illustration; emoji; trend arrows on figures that have no trend.

## Fixed constraints for all three

- **Themes.** Light (parchment) and dark (night-navy) for every screen and state.
- **Read-only.** No button, switch, menu or form that changes anything. The only controls are Refresh (reloads the page), the 7 or 30 day toggle on the chart, a theme control, and "Back to EdenForge". Administrator access is granted and removed from a command line, never on this screen: design no sign-up, invite or access management.
- **Only what can be measured.** Do not show or imply active users, sessions, visits, page views, retention, growth rate, conversion or traffic. There is no such data. "Registered users" must never be labelled or styled as "active".
- **Synthetic data only.** Use the numbers below. No real names, emails or account identifiers anywhere, including placeholder avatars with names.

## Content

A shell separate from the player app:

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
8. Proposals: total, active, withdrawn; and how many are hidden
9. Infrastructure (see below)

Every figure needs a plain-language definition and its source, inline or behind a disclosure. Example: "Registered users: accounts that exist with the sign-in provider. Not a measure of activity."

Freshness: "As of 14:02 UTC" on the page. No live updating.

### The Infrastructure section

It holds two different kinds of thing, and the design must make the difference impossible to miss:

- **Database size (logical)** — one measured figure. Definition: "The size PostgreSQL reports for this database. It is not what the hosting provider meters or bills."
- **Provider quotas — not measured here** — storage, compute and transfer limits belong to the hosting providers and are not available to EdenForge. Show only two plain outbound links, "Open Neon console" and "Open Vercel dashboard", with one sentence saying the quotas are read there.

Do not draw a gauge, progress bar, percentage, limit or warning threshold against the logical size, and do not place it where it could be read as quota usage.

## States to design, in each direction

- **Loaded**, with the synthetic data.
- **Loading.** Skeleton placeholders in the shape of the content. No spinner over content. Safe with reduced motion.
- **Empty.** A new installation: zeros and an empty chart with one sentence. No illustration.
- **Young installation.** First registration 12 days ago: the chart shows 12 days, and the earlier days are absent.
- **Unavailable metric.** A figure that could not be computed reads "Unavailable" with a short reason and is visibly different from 0. Show the variant where the registration figures and chart are unavailable and everything else loads.
- **Error.** The overview could not be loaded; nothing was changed; Retry. Only a verified administrator ever sees it.
- **Not found.** Visitors who are signed out, and signed-in people without administrator access, get the same standard not-found page as any unknown address: no sign-in prompt, no "access denied", no administration shell and no hint that an administration area exists. EdenForge has no custom not-found page today, so the one you design applies to every unknown address. It belongs to the player app and offers a way back to it.

## Layouts

Desktop 1280 and 1600 px, tablet 768 px, mobile 390 px. On mobile nothing scrolls horizontally and the first screen answers "how many registered, how many today". A sidebar from 1024 px and a compact top bar below it is the expected pattern, but a direction may argue for something else.

## Accessibility

Keyboard reachable in reading order, visible focus, no meaning carried by colour alone, tabular figures for numbers, the refresh result announced, reduced motion respected, text contrast at WCAG AA in both themes.

## Synthetic data

| Figure                           | Value                                          |
| -------------------------------- | ---------------------------------------------- |
| Registered users                 | 1,284                                          |
| New today                        | 17                                             |
| Last 7 days                      | 212                                            |
| Last 30 days                     | 1,031                                          |
| Accounts using Cloud collections | 866                                            |
| Cloud teams                      | 2,140 across 512 accounts                      |
| Collection links                 | 301 active, 44 revoked, 97 expired             |
| Team links                       | 188 active, 21 revoked, 36 expired             |
| Active public links              | 553 (301 + 188 + 64 open requests)             |
| Strategy Requests                | 64 open, 119 closed, 208 expired               |
| Proposals                        | 733 total: 702 active, 31 withdrawn; 12 hidden |
| Database size (logical)          | 41 MB                                          |

For the chart, invent a plausible daily series for the last 30 days that sums to 1,031, with its last 7 days summing to 212 and today 17. (The other 253 accounts registered earlier.) For the young-installation state use 96 registered users, all within the last 12 days.

## What to deliver

For each of A, B and C: the loaded overview at 1280 px and 390 px in both themes; the 768 px and 1600 px layouts in one theme; and the loading, empty, young-installation, unavailable-metric, error and not-found states at one size. Then a short comparison of the three, and which you would choose for a single owner checking in once a day, with your reason.

## Out of scope

Users, content, links, reports, controls, audit, sanctions, notifications, settings, any onboarding, live hosting-provider data, and anything that writes.
