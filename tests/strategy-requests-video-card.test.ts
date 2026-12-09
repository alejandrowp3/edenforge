import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  embedFrame,
  embedUrl,
  formatStart,
  validVideo,
  watchUrl,
} from "../src/features/strategy-requests/video-embed.ts";

const id = "dQw4w9WgXcQ";

test("embed URL is rebuilt from the id and start only", () => {
  assert.equal(
    embedUrl({ id }),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  );
  assert.equal(
    embedUrl({ id, start: 0 }),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  );
  assert.equal(
    embedUrl({ id, start: 125 }),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=125",
  );
  const url = new URL(embedUrl({ id, start: 9, note: "ignored" }));
  assert.deepEqual([...url.searchParams.keys()], ["start"]);
});

test("watch URL is rebuilt, never taken from input", () => {
  assert.equal(watchUrl({ id }), `https://www.youtube.com/watch?v=${id}`);
  assert.equal(
    watchUrl({ id, start: 90 }),
    `https://www.youtube.com/watch?v=${id}&t=90s`,
  );
});

test("an invalid reference never reaches a URL", () => {
  for (const bad of [
    null,
    {},
    { id: "short" },
    { id: "a".repeat(12) },
    { id: "javascript:alert", start: 1 },
    { id, start: -1 },
    { id, start: 43_200 },
    { id, extra: true },
    { id, note: " " },
  ])
    assert.equal(validVideo(bad), null, JSON.stringify(bad));
  assert.deepEqual(validVideo({ id, start: 43_199, note: "ok" }), {
    id,
    start: 43_199,
    note: "ok",
  });
});

test("timestamps are formatted for people", () => {
  assert.equal(formatStart(0), "0:00");
  assert.equal(formatStart(75), "1:15");
  assert.equal(formatStart(3725), "1:02:05");
  assert.equal(formatStart(43_199), "11:59:59");
});

test("D-S2-1 frame attributes are exactly the approved ones", () => {
  assert.deepEqual(embedFrame, {
    referrerPolicy: "origin",
    sandbox:
      "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox",
    allow: "fullscreen",
    loading: "lazy",
  });
});

test("the component cannot render the iframe without the guarded attributes (Error 153 guard)", () => {
  const source = readFileSync(
    new URL(
      "../src/features/strategy-requests/video-card.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  const frame = /<iframe[\s\S]*?\/>/.exec(source)?.[0] ?? "";
  for (const attr of [
    "src={embedUrl(ref)}",
    "referrerPolicy={embedFrame.referrerPolicy}",
    "sandbox={embedFrame.sandbox}",
    "allow={embedFrame.allow}",
    "loading={embedFrame.loading}",
  ])
    assert.ok(frame.includes(attr), `iframe lacks ${attr}`);
  assert.ok(!/autoplay|allowFullScreen|srcDoc/i.test(frame));
  // Nothing before Play: no thumbnail host, preconnect, preload or dns-prefetch.
  assert.ok(
    !/ytimg|preconnect|dns-prefetch|rel="preload"|<img|<link/i.test(code),
  );
  // The iframe is only reachable through the `playing` branch.
  assert.ok(/\{playing \?\s*\(\s*<div[^>]*>\s*<iframe/.test(source));
});
