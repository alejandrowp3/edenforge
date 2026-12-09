# S2 — YouTube integration feasibility lab

Experimental, synthetic, never merged. No database, no authentication, no Production. Findings: `docs/strategy-requests-s2-youtube-findings.md`.

- `server.mjs`: isolated Node server for `/lab` with configurable CSP (`csp=off|enforce|nofame|report`), iframe referrer policy (`iref=none|origin|swoc`), sandbox (`sandbox=…`) and `allow`. The page always sends `Referrer-Policy: no-referrer` like the share pages. References are normalized by the merged P1 parser (`src/features/strategy-requests/video.ts`).
- `src/app/s2-lab/` (this branch only): the same card inside the real Next.js app, with a route-scoped CSP set from `next.config.ts` (`?csp=enforce|report`).
- `harness.mjs`, `run-all.mjs <browser> [group]`, `run-next.mjs`, `find-*.mjs`, `popup-test.mjs`: Playwright runners. Evidence JSON is in `results/`; screenshots stay in `.playwright-cli/s2/` (not committed: they contain third-party video frames).

```powershell
pnpm install
$env:S2_FIREFOX = "<path to firefox.exe>"; $env:S2_WEBKIT = "<path to Playwright.exe>"   # only if the installed build differs from playwright-core
node experiments/s2-youtube/run-all.mjs chromium          # standalone lab
pnpm build; pnpm exec next start --port 3190              # then:
node experiments/s2-youtube/run-next.mjs                  # real Next build, S2_NEXT=<origin> for a Preview
```
