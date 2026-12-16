# EdenForge engineering principles

- Ship working, independently deployable vertical slices. Prefer framework conventions and keep the project deployable.
- Keep planning and documentation lean. Use focused tests for data integrity and other concrete regressions.
- Keep player data in Zustand, fetched catalogs in TanStack Query, temporary input in React, appearance in next-themes, and shared snapshots in the URL.
- Preserve stable form and identity IDs. Validate imported data, stored collections, and shared links before use.
- Keep private research and assets with unresolved redistribution rights outside public builds and Git. Record provenance and permission for public assets.
- Make ownership registration fast and accessible on small screens. Respect keyboard input and reduced motion.
- Use Node.js 24 and pnpm 10. Check peer compatibility and run lint, type checks, focused tests, and a production build before release.
- Before implementing or recommending a Next.js API, check the version pinned in the lockfile and read the matching guide and reference in `node_modules/next/dist/docs/`. If they are missing, use official documentation compatible with that version and record how it differs from Latest. Verify stability, flags, and the syntax of the installed CLI.
- Every new capability needs a concrete benefit, its impact and cost, and verifiable acceptance criteria. Installs, upgrades, and diagnostics with external effects follow the project's approval process. Keep `agentRules` and `agentUpgrade` off, and do not install tools automatically.
- Build UI with the EdenForge Design System: semantic tokens and the shared components described in `docs/design-system.md`. Edit `src/styles/edenforge.tokens.json` and run `pnpm tokens:build` instead of hard-coding colors, and reuse existing components before adding new ones.

## Browser validation

- Install the official CLI with `npm install -g @playwright/cli@latest` and run `playwright-cli install` from this repository. Use the global `playwright-cli` skill for your agent when available and `playwright-cli --help` for command syntax.
- For meaningful frontend changes, inspect the running app before editing. After the relevant code checks, open the updated app with the official Playwright CLI in a named, isolated session. Inspect the rendered DOM and styles, exercise affected controls, and check relevant viewport sizes, console errors, and failed requests. Capture and examine screenshots when the UI changes. Report what you observed and what remains unverified. Scale testing to the change.
- For an approved Claude Design prototype, render the prototype and the Next.js app with the same viewport, theme, and comparable data. Capture and compare both, then correct meaningful differences within the EdenForge Design System.
- Use synthetic data on localhost. Use a separate browser context for each guest, account, or read-only shared view when testing storage isolation. Keep screenshots, traces, reports, temporary fixtures, and saved storage in `.playwright-cli/`. Never commit cookies, credentials, or real player data. Close only sessions and servers you started.

```powershell
pnpm dev --hostname 127.0.0.1 --port 3000
# In a second terminal, from the repository root
playwright-cli -s=edenforge open http://127.0.0.1:3000
playwright-cli -s=edenforge snapshot
playwright-cli -s=edenforge resize 390 844
playwright-cli -s=edenforge console error
playwright-cli -s=edenforge requests
playwright-cli -s=edenforge close
```

## Infrastructure and testing cost

These rules are mandatory for every development agent and session.

- Test on disposable, synthetic databases first. Remote Neon is never the default.
- GitHub Actions, with an ephemeral PostgreSQL 17 service, is the default environment for database integration tests.
- Local Docker runs are optional. Never require Docker Desktop, and do not start it on the owner's computer unasked.
- Never give CI Neon or Production credentials.
- In these rules a remote test is one against Neon or Production; CI runs on their own database are not.
- Use remote Neon only when the behavior being tested genuinely depends on Neon infrastructure or managed authentication.
- Production exists to serve players.
- Production testing is limited to explicitly authorized, minimal release smoke tests.
- No autonomous creation of Neon projects, branches, remote databases, snapshots or synthetic cloud accounts.
- No paid upgrades without owner authorization.
- Before an authorized remote test, document its scope, necessity, expected storage, network transfer, compute consumption and cleanup plan.
- Verify cleanup after every remote test.
- A stopped test process is not proof that its resources were cleaned up.
- Never repeat expensive remote tests without a specific unanswered question.
- Do not weaken security or functional coverage merely to reduce resource consumption.
- Destructive actions require explicit authorization of the exact resources.
- Prefer proportional engineering appropriate for a small public-beta project.
