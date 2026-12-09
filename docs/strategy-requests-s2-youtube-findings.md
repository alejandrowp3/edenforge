# S2 — YouTube integration feasibility: findings

Source: experimental PR #27 (`spike/s2-youtube-feasibility`, Draft, **not merged and preserved as the historical experiment**), reviewed at HEAD `826cea95b75022bfaf7cf6d62a1600dcc16504dd`. The tested laboratory code is in commits `c0fbcba` and `fe8cb29` of that branch (base `main` at `cc5913c`); `7d2098f` and `826cea9` add the findings, results and wording corrections. Synthetic data, no database, no authentication, no Production. This report was transferred unchanged in substance by a documentation-only PR; the experimental route, Next configuration and laboratory implementation are **not** in `main`. Reproduction: `experiments/s2-youtube/README.md` on the experiment branch. Evidence JSON: `experiments/s2-youtube/results/` on the experiment branch. Screenshots were never committed (third-party video frames); they were kept in `.playwright-cli/s2/` of the author's worktree. The decision record and P6 acceptance requirements are in the technical plan §22.

## Decision

**Click-to-load embedding of `youtube-nocookie.com` is feasible and meets the privacy requirements, with one mandatory condition:** the player iframe must carry `referrerpolicy="origin"` (or `strict-origin-when-cross-origin`). With the share-page `Referrer-Policy: no-referrer` inherited, YouTube refuses to play (**Error 153**, reproduced in Chromium, Firefox and WebKit, localhost and a real HTTPS Preview). The page-level policy does not need to change.

Recommended P6 configuration (all verified in the cases below unless marked):

| Setting                    | Value                                                                                              | Why                                                                                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iframe `src`               | `https://www.youtube-nocookie.com/embed/<id>?start=<n>&rel=0` rebuilt from stored `id` and `start` | played, timestamp honored; no other parameter                                                                                                                                                             |
| iframe `referrerpolicy`    | `origin`                                                                                           | without it: Error 153. Sends only `scheme://host/`, never path, query or fragment (token)                                                                                                                 |
| page `Referrer-Policy`     | unchanged `no-referrer`                                                                            | not weakened globally; only this iframe request carries the origin                                                                                                                                        |
| iframe `sandbox`           | `allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox`                      | `allow-scripts` alone gives a blank player; `allow-popups` is needed for the player's own "Watch on YouTube" button in unavailable states (verified: blocked without it). `allow-presentation` not needed |
| iframe `allow`             | `fullscreen` only                                                                                  | fullscreen works; without it fullscreen is unavailable. No `autoplay`. `encrypted-media`, `picture-in-picture` not required for these videos (not tested for DRM or PiP)                                  |
| `loading`                  | `lazy`                                                                                             | harmless; iframe is created only on Play                                                                                                                                                                  |
| CSP on routes with players | `frame-src https://www.youtube-nocookie.com` (plus the route's own policy)                         | enforced policy without it blocks the iframe in all three browsers with a `frame-src` violation; report-only reports it and plays                                                                         |
| External link              | always visible, `target="_blank" rel="noopener noreferrer"`, URL rebuilt from `id` and `start`     | embed failures cannot be detected by the parent page (cross-origin), so the fallback must not depend on detection                                                                                         |

The player UI needs **two clicks**: EdenForge's "Play here", then YouTube's own play button (no autoplay requested). A one-click variant (`autoplay=1` plus `allow="autoplay"`) was not tested.

## Browser matrix

Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2 (Playwright builds, headless, Windows). The Firefox and WebKit builds on this machine are revisions 1572 and 2388 while `playwright-core` expects 1578 and 2395, so they were launched through `executablePath` (version skew, disclosed). **WebKit here is the Playwright WebKit build, not Safari.** Real Safari was not available.

| Check                                                                      | Chromium                                                                               | Firefox         | WebKit (Playwright)                                                                                   |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------- |
| No external request in 10 s idle before Play                               | ✓ (0)                                                                                  | ✓ (0)           | ✓ (0)                                                                                                 |
| Inline playback (card 0, `origin`)                                         | ✓                                                                                      | ✓               | ✗ player loads, media never started (readyState 0) — **unverified**                                   |
| Start timestamp 1:30                                                       | ✓ 92 s (3 of 4 runs started; one run's click on YouTube's own button did not register) | ✓ 91.6 s        | unverified                                                                                            |
| Fullscreen (`allow="fullscreen"`)                                          | ✓ `fullscreenElement` = IFRAME                                                         | ✓               | unverified (player never started)                                                                     |
| Fullscreen without `allow`                                                 | not available                                                                          | not available   | n/a                                                                                                   |
| Multiple attachments on one page (four cards)                              | ✓ rendered; each played individually                                                   | ✓               | ✓ rendered. **Simultaneous playback of two players was not tested**                                   |
| Nonexistent id                                                             | ✓ "This video is unavailable" + Watch on YouTube                                       | ✓               | ✓                                                                                                     |
| Referrer `none` (inherit)                                                  | **Error 153**                                                                          | **Error 153**   | **Error 153**                                                                                         |
| Referrer `origin`, `strict-origin-when-cross-origin`                       | ✓ loads/plays                                                                          | ✓               | loads                                                                                                 |
| Sandbox: none / scripts+same-origin / +presentation / +popups              | ✓ all                                                                                  | ✓ all           | loads                                                                                                 |
| Sandbox `allow-scripts` only                                               | ✗ blank                                                                                | ✗ blank         | ✗ blank                                                                                               |
| CSP enforced with frame-src                                                | ✓                                                                                      | ✓               | ✓                                                                                                     |
| CSP enforced without frame-src                                             | blocked, 1 violation                                                                   | blocked         | blocked                                                                                               |
| CSP report-only `frame-src 'none'`                                         | plays, violations reported                                                             | plays, reported | loads, reported                                                                                       |
| Keyboard: Tab → Play → Enter → Close → Enter returns focus to Play         | ✓                                                                                      | ✓               | ✓ focus; "Open on YouTube" link not in Tab order (WebKit default: links are not tab stops, as Safari) |
| 320 px and 390 px, light and dark: no horizontal overflow, targets ≥ 44 px | ✓ (320: 44, 390: 46)                                                                   | ✓               | ✓                                                                                                     |
| Real HTTPS Preview origin (Next.js build)                                  | ✓ plays, timestamp ✓, Error 153 without referrer policy                                | ✓               | loads, media unverified                                                                               |

## Privacy and network evidence

All from Playwright network logs (`results/*.json`).

- **Before Play: zero requests to any non-EdenForge host** in all three browsers, including 10 s idle. No thumbnail (`i.ytimg.com`) request, no `fonts.googleapis`, no Google host. The only external request on the Vercel Preview was the Vercel toolbar script `vercel.live/_next-live/feedback/feedback.js` (Preview-only, blocked by the CSP; irrelevant in Production).
- **No automatic playback:** after Play the player is cued and paused; it starts only after YouTube's own button.
- **After Play** the iframe contacts `www.youtube-nocookie.com`, `www.google.com`, `i.ytimg.com`, `yt3.ggpht.com`, `www.gstatic.com`, `fonts.gstatic.com`, `jnn-pa.googleapis.com` and `*.googlevideo.com`. This is YouTube's own document and is not governed by the parent CSP; EdenForge cannot restrict it. The Play card should say that playing a video contacts YouTube and Google.
- **Leakage:** the synthetic capability token (`#r=SYNTH_r_…`, fragment only), a synthetic collection marker and a synthetic account id were searched in every request URL, header and body of every case: **0 occurrences**. The `Referer` sent to YouTube was the origin only (`http://127.0.0.1:<port>/` or the Preview origin).
- **Cookies:** no cookie was stored in the browser context by the nocookie embed in any browser (context cookie jar empty).
- **Leaving the player:** Close removes the iframe from the DOM (0 iframes, 0 YouTube frames) and returns focus to Play in all three browsers. Within the next 0.5 s the iframe's own unload flushes 2–4 telemetry calls to `youtube-nocookie.com` (`/api/stats/qoe`, `/api/stats/watchtime`, `/api/stats/atr`, `/youtubei/v1/log_event`), then nothing within the 4 s window observed. Longer-term quiet and navigation-away (not only Close) were not measured.

## Findings that change P6

1. **Referrer policy is mandatory per iframe** (above). The share-page privacy guarantee is not weakened.
2. **"Unavailable" cannot be detected by the page.** The embed is cross-origin, so P6 cannot swap to a fallback automatically; keep the external link and a "Not playing? Open on YouTube" line visible whenever a player is open.
3. **Embeddability depends on the embedding origin.** At least sixteen popular music videos showed "This video is unavailable" when embedded from `http://127.0.0.1`, but **embedded and played on the HTTPS Preview origin**. A localhost test therefore cannot validate availability behavior, and **I did not find a genuinely embedding-disabled video** to test on HTTPS. Verified unavailable states: a nonexistent id (HTTPS and localhost) and origin-restricted videos on localhost. A real "owner disabled embedding" case is **unverified**.
4. **Next.js:** the production build serves and plays under a route-scoped enforced CSP `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` with zero violations. `'unsafe-inline'` was needed for Next's inline scripts. **A nonce-based strict `script-src` was not tested** and would require a `proxy.ts` change; P6 should treat that as an explicit acceptance item or keep `frame-src` as the only new directive on a Report-Only policy first.
5. **P1 parser gap:** `parseYouTubeReference` rejects `https://www.youtube-nocookie.com/embed/<id>` (only the bare `youtube-nocookie.com` host is accepted) and `music.youtube.com`. The `www.` form is what YouTube's privacy-enhanced embed code produces. Suggest a small P1 follow-up to accept it; not changed here.
6. **Fullscreen works** with `allow="fullscreen"` only (Chromium warns that `allow` takes precedence over `allowfullscreen`; use `allow`).

## Failed, unverified or inconclusive

- **Real Safari (macOS/iOS), WebKit playback, real mobile devices, TalkBack/VoiceOver/NVDA:** not tested. The 320/390 results are viewport emulation only; the YouTube player's own controls are cramped at 320 px but usable.
- **Playwright WebKit never started media** (readyState 0 after YouTube's play button); cause not determined (build media support, not a policy issue, but not proven).
- **Genuine non-embeddable video on HTTPS;** consent screens in the EU; ad blockers and Firefox strict tracking protection; Brave; autoplay variant; DRM/`encrypted-media`; picture-in-picture; long soak.
- **Chromium "Page crashed"** twice in the Next runner while polling the origin-restricted unavailable embed; **not reproduced** in a 30 s soak of the standalone lab in Chromium and Firefox. Unexplained, treated as a harness artifact.
- **Playback start in automation is flaky** (YouTube's own button timing); rows where `t=0` and `paused=false/true` without an error text are "not started", not failures.
- Production origin `edenforge.vercel.app` was not used (not allowed); an HTTPS Vercel Preview origin was.

## Preview deployments used

Two Vercel Preview deployments of the experiment branch were used for the real HTTPS origin checks, protected by Vercel Authentication and reached through a temporary shareable link. No credential, bypass secret or share token is recorded in this document. The Preview contained only the experimental route and the unchanged application. No Production deployment, variable or setting was touched, and project-wide authentication settings were not changed.

## Recommendation for P6

1. Build `VideoCard` as click-to-load with the exact configuration above; create the iframe on Play, remove it on Close or unmount.
2. Add `frame-src https://www.youtube-nocookie.com` only on routes that render players, first as `Content-Security-Policy-Report-Only`, then enforced; do not add it to `/t`, `/s` or the closed-request page (no videos there).
3. Keep `Referrer-Policy: no-referrer` on the document; set `referrerpolicy="origin"` on the iframe only.
4. Show an always-visible "Open on YouTube" link and a disclosure that playing contacts YouTube and Google and discloses the EdenForge origin.
5. Accept `www.youtube-nocookie.com` in the parser (P1 follow-up).
6. P6 acceptance: network log with zero external requests before Play, iframe removal on Close and unmount, Error-153 regression test (iframe without referrerpolicy must fail in the test so a future refactor cannot drop it), real-Safari and mobile checks recorded before Production, nonce CSP decision.
