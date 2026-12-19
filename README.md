# EdenForge

A free, unofficial companion for _Another Eden: The Cat Beyond Time and Space_. Players keep track of their roster, plan teams with weapons, armor and Grastas, share a team with one link, and ask other players for help with a boss. It is a fan project, it has no ads, and it is not affiliated with the game's makers.

**Live:** [edenforge.vercel.app](https://edenforge.vercel.app) · **Status:** public beta · **Made by one person, with AI tools.** [How it was built, and what the AI did and did not do](https://edenforge.vercel.app/how-it-was-built).

![The Traveller's Codex: a collection screen with owned characters, Light points and filters](docs/images/readme-collection.png)

_Screenshots use synthetic data. The game's character artwork is not in this repository, so the app shows a placeholder emblem where a portrait would be._

## What it does

- **Collection.** Mark which character styles you own, with rarity, Stellar Awakening and Light or Shadow points. It works in the browser with no account, with undo, JSON backups and a view that adapts from phone to desktop.
- **Team Builder.** Four frontline seats, two in reserve and two Sidekicks. Each seat shows its weapon, armor, four Grastas and Light or Shadow points, and a tap on that area opens the equipment editor. Locked slots follow the game's point thresholds.
- **Share a team.** One link shows the formation, strategy and equipment to anyone. The recipient can copy it into their own library.
- **Strategy Requests.** Stuck on a boss? Publish what you own, and other players propose teams from your characters.
- **Optional account.** Signing in syncs the collection and teams across devices. Everything above except the last two works without one.

![The Team Builder on desktop, dark theme, with weapons, armor and Grastas on the seat cards](docs/images/readme-team-builder.png)

<img src="docs/images/readme-team-builder-mobile.png" alt="The Team Builder on a phone, with gear tiles and Grasta dots on each seat" width="260">

## Decisions worth reading

**Sharing a team without exposing the account.** A team link is a read-only copy of one confirmed version of a team, not a live view. Before publishing, the owner sees exactly what will be public and chooses how long it lasts (7 days, 30 days or never). The public copy has a strict schema and leaves out the account, other teams and collection data. The link's secret travels in the URL fragment and is sent in a POST, so it does not appear in server logs or referrers. The server derives the token and stores only its digest. The owner can revoke the link at any time. Opening a link never changes the sender's data: the recipient copies it into their own library, as a new independent team. Publishing a team needs an account, precisely so that it can be revoked. A collection link made without one is self-contained and cannot be, and the share dialog says so. Details: [docs/community-team-sharing.md](docs/community-team-sharing.md), [docs/guest-links-v2.md](docs/guest-links-v2.md).

**Asking for help with a boss, without building a social network.** A request shows only the characters you choose to disclose, after a preview of exactly that. Anyone with the link can read it and propose a team, but proposals are visible only to the requester and the person who wrote them. There are no feeds, ratings, chat or reputation, so there is little to abuse and no crowd to moderate. Contributors use an alias, not their account name. The requester can save a proposal as their own team. Details: [docs/strategy-requests-discovery.md](docs/strategy-requests-discovery.md).

**Protecting the account.** The database stores an account ID and the game data, not the name or email Google provides; the sign-in service handles those during the session. Every request that touches private data re-verifies the session. Rows are protected by Postgres row-level security, and each write is a short transaction that applies the account ID from the verified session. Cloud edits are versioned: a stale edit asks the user to review the current data instead of overwriting it, and a repeated request returns the same result instead of repeating the action. The Content-Security-Policy is enforced, and shared pages are marked no-store, no-referrer and no-index. The [privacy page](https://edenforge.vercel.app/privacy) is written to match what the code does.

**Saying what is not known.** The catalog is partial and not fully verified, and the app treats "unknown" as different from "unavailable" and from "zero". A Cloud team shows no locked slots until the collection has been loaded, because until then it does not know the player's points. The [credits page](https://edenforge.vercel.app/credits) lists what has and has not been checked, and where the data comes from.

## How it is built

Next.js 16 and React 19 with TypeScript and Tailwind 4. Player data lives in Zustand, fetched catalogs in TanStack Query, and shared snapshots in the URL. Zod validates every import, stored collection and shared link before use. Accounts use Neon Auth, and Cloud data lives in Neon Postgres through Drizzle. The interface follows a small design system with semantic tokens, in light and dark themes, and respects reduced motion.

Each change goes through a pull request with type checking, linting, hundreds of unit tests and a production build. Database and API behavior is tested against disposable databases in GitHub Actions. Production releases are staged and checked before and after they take traffic.

## Rights

EdenForge is non-commercial. Character artwork belongs to its owners, is not part of this repository, and has not been cleared for redistribution. The [credits page](https://edenforge.vercel.app/credits) explains this, and a rights holder who wants something changed or removed can use the contact page.

## Quick start

Use Node.js 24 LTS and pnpm 10.24.0. Run these commands from the repository root.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open [EdenForge](http://127.0.0.1:3000). A fresh checkout runs with the public catalog. The app uses Next.js and React, with TanStack Query for catalog data and Zustand for local collection state.

Links generated on localhost open only on the device running that instance. Use a JSON export to send a collection from a local checkout. A shared link can show full details only for forms in the viewer's catalog. Other owned form IDs remain visible in the snapshot.

## Catalog and artwork

**Private development catalog.** Place your own copy of the source dataset at `research/collection.json`, then run `pnpm catalog:update`. The command validates the input, reports additions and changes, and keeps the last valid catalog if validation fails. Back up `research/generated/catalog.json` privately to preserve the ID registry. When a source slug changes, pass `--aliases aliases.json` after the input path and map each new slug to its retired slug.

**Public catalog.** Use `pnpm catalog:update --public path-to-normalized.json` to update the [public catalog](public/data/characters.v1.json). The catalog cross-checks form and rank data against WFS announcements and character profiles. Element lists and personality tags can be partial. A missing awakening eligibility value means the sources did not establish it. Players can record an awakening they have observed in their game.

**Portraits.** Keep source artwork under `research/`. Import an authorized image with:

```sh
pnpm portrait:import aldo research/portraits/aldo.png --credit "Creator" --permission "Permission or license reference"
```

The importer produces a transparent WebP and records its provenance. For a portrait cleared for public redistribution, record the attribution and permission, then add the exact exception `!/public/portraits/<form-id>.webp` to both `.gitignore` and `.vercelignore` before importing with `--public`. Use `--source` to record a public source page for a local image.

For a local batch, create a private manifest with entries such as `{"sourceId":"aldo","input":"portraits/aldo.png"}` inside a JSON array. Local inputs are relative to the manifest. Entries can also use authorized HTTPS image URLs and supply their own `credit`, `permission`, and `source` fields.

```sh
pnpm portrait:import --manifest research/portraits.json --credit "Creator" --permission "Permission or license reference"
```

Another Tier serves portraits by form slug. The Encounter Simulator maps its own internal character IDs and rarity suffixes to artwork extracted from the game. These mappings help match authorized images to EdenForge form IDs. Public redistribution still requires permission from the rights holder. [Another Tier](https://anothertier.com/) · [Encounter Simulator mappings and image provenance](https://github.com/ae-encounter-sim/ae-encounter-sim.github.io)

## Development and deployment

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

Run `pnpm format` to apply Prettier. Dependencies resolve from the official npm registry using the committed lockfile and strict peer checks. ESLint 9 is pinned for compatibility with the Next.js ESLint preset's plugins.

For Vercel, use the Next.js preset, Node.js 24, and the repository root. A production build serves the public catalog and needs no environment variables. Keep environment files, credentials, machine-specific settings, player exports, and the private research directory outside version control.

### Neon development database

The official Neon skills are versioned under `.agents/skills/`. Claude Code can install the same skills into its local project directory with `npx neonctl@9.13.0 skills --agent claude-code -y`. The shared `.mcp.json` uses OAuth scoped to EdenForge. Approve it and sign in from Claude Code when prompted.

Guest mode uses local browser storage. Signed-in users with cloud configuration use their own Neon collection. Use an isolated Neon development branch with synthetic data and a separate production branch. Keep the database values from `.env.example` in `.env.database.local` or a secret manager.

- Review the SQL in `drizzle/` before running `pnpm db:migrate` with a **direct** migration URL. The migration creates the `edenforge_runtime` login without a password or administrative role membership. Set its first password through the encrypted direct connection and keep it out of shell history and logs. Neon can rotate the password after it exists. Configure the **pooled** runtime URL separately and keep the migration credential out of the deployed application.
- Run `pnpm db:seed` after migrating or updating `public/data/characters.v1.json`. The public JSON is authoritative. The seed validates it and upserts stable IDs without deleting historical rows. Player rows retain their original keys even when a matching catalog row is absent. Nullable catalog references and progression values preserve missing metadata.
- Run `pnpm test:db` against a development database named `edenforge_test`. Configure the optional test Auth URL only for disposable development Auth; the suite creates synthetic users. Normal `pnpm test` and `pnpm build` require no database. No build applies migrations.
- The Neon WebSocket driver runs short Drizzle transactions through the pooled endpoint. Each transaction applies the account ID from a verified session. Cloud writes lock and advance one collection revision, even for batch edits and replacements. A stale edit asks the user to review the current collection. A repeat of the last committed request returns its result. Existing row revisions are retained.
- Run `pnpm test:cloud-api` against a running localhost build with development Auth and the pooled test database. Load `NEON_AUTH_APP_ORIGIN` and `EDENFORGE_TEST_AUTH_URL` into the test process. This suite creates synthetic accounts and exercises the real API.
- Run `pnpm test:sharing-api` with the same configuration plus the development test runtime and migration URLs. The sharing suite verifies the real resolver permissions and uses the migration connection to prepare an expired synthetic link.

### Accounts

Set `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, and `NEON_AUTH_APP_ORIGIN` when building and serving the Auth-enabled app. Use the development Auth endpoint on localhost and generate a fresh cookie secret. Set `EDENFORGE_DATABASE_URL` to the pooled runtime URL to enable Cloud Mode. Signing in keeps the original browser copy and offers an explicit import, merge, or replacement. The guest copy and cloud collection stay separate. Exports and share links use confirmed cloud data.

Google can use Neon's shared development provider. Before production, configure Google's OAuth consent screen and create a dedicated **Web application** client. Set its authorized redirect URI to `<NEON_AUTH_BASE_URL>/callback/google` using the production Auth branch URL. Add that client's credentials and the HTTPS app origin to the same Neon Auth branch. Keep Discord disabled until its OAuth credentials and `<NEON_AUTH_BASE_URL>/callback/discord` are configured and tested. Store provider credentials in Neon.

Hosted sharing makes a read-only copy of a confirmed cloud revision. Link owners can revoke future access and create replacement links. Guest snapshot links remain self-contained and cannot be revoked. Accounts can keep 12 active links and 64 total records. The anonymous resolver uses an in-memory rate limit per application instance, so limits reset on restart and are independent across instances.

See [cloud release operations](docs/cloud-release.md) for migration, rollback, recovery, account deletion and public resolver setup, and the [production release plan](docs/production-release.md).

## Credits and attribution

- **Wright Flyer Studios (WFS)** develops _Another Eden: The Cat Beyond Time and Space_. EdenForge is a fan project. [Official game site](https://en.another-eden.jp/)
- **Gacha.gg** provides a reference for cross-checking factual character attributes and available star ranks. [Another Eden character reference](https://www.gacha.gg/another-eden/characters)
- **Altema** provides Japanese references for checking equipment and personality tags. [Character index](https://altema.jp/anaden/charalist-2)
- **Another Tier and its Chinese community mirror** are credited for the optional private catalog adapter's input. [Another Tier](https://anothertier.com/) · [Chinese community mirror](https://github.com/handsomer89/another-tier-cn/blob/main/data/collection.json)

Attribution identifies the source. Public inclusion of third-party artwork or datasets requires separate redistribution permission.
