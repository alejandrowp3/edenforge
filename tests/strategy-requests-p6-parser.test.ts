import assert from "node:assert/strict";
import test from "node:test";
import { parseYouTubeReference } from "../src/features/strategy-requests/video.ts";

// D-S2-1 (technical plan §22.2 item 9): the www embed host is accepted without broadening anything else.
const id = "dQw4w9WgXcQ";
const invalid = { ok: false, code: "video-invalid" };

test("the www.youtube-nocookie.com embed URL is accepted", () => {
  assert.deepEqual(
    parseYouTubeReference(`https://www.youtube-nocookie.com/embed/${id}`),
    { ok: true, video: { id } },
  );
  assert.deepEqual(
    parseYouTubeReference(`https://www.youtube-nocookie.com/embed/${id}/`),
    { ok: true, video: { id } },
  );
  assert.deepEqual(
    parseYouTubeReference(
      `https://www.youtube-nocookie.com/embed/${id}?start=90`,
    ),
    { ok: true, video: { id, start: 90 } },
  );
});

test("the previously accepted hosts and paths are unchanged", () => {
  for (const url of [
    `https://youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=${id}`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtube.com/shorts/${id}`,
    `https://youtube.com/live/${id}`,
    `https://youtube.com/embed/${id}`,
    `https://youtu.be/${id}`,
    `https://youtube-nocookie.com/embed/${id}`,
  ])
    assert.deepEqual(parseYouTubeReference(url), { ok: true, video: { id } });
});

test("no other nocookie host, path, port, userinfo or look-alike is accepted", () => {
  for (const url of [
    // the www host accepts the embed path only
    `https://www.youtube-nocookie.com/watch?v=${id}`,
    `https://www.youtube-nocookie.com/shorts/${id}`,
    `https://www.youtube-nocookie.com/live/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}/extra`,
    `https://www.youtube-nocookie.com/embed/short`,
    `https://www.youtube-nocookie.com/embed/${id}x`,
    `https://www.youtube-nocookie.com/`,
    // authority tricks
    `https://www.youtube-nocookie.com:443/embed/${id}`,
    `https://www.youtube-nocookie.com:8443/embed/${id}`,
    `https://user@www.youtube-nocookie.com/embed/${id}`,
    `https://user:pass@www.youtube-nocookie.com/embed/${id}`,
    // look-alikes and other embed hosts
    `https://www.youtube-nocookie.com.evil.test/embed/${id}`,
    `https://evil.www.youtube-nocookie.com/embed/${id}`,
    `https://www2.youtube-nocookie.com/embed/${id}`,
    `https://foo.youtube-nocookie.com/embed/${id}`,
    `https://m.youtube-nocookie.com/embed/${id}`,
    `https://www.youtube-nocookie.co/embed/${id}`,
    `https://www.youtube-nocookie.com.mx/embed/${id}`,
    `https://youtube-nocookie.com.evil.test/embed/${id}`,
    `https://www.youtu.be/${id}`,
    `https://music.youtube.com/watch?v=${id}`,
    `https://music.youtube.com/embed/${id}`,
    // markup and schemes
    `<iframe src="https://www.youtube-nocookie.com/embed/${id}"></iframe>`,
    `javascript:alert(1)//www.youtube-nocookie.com/embed/${id}`,
    `ftp://www.youtube-nocookie.com/embed/${id}`,
    `//www.youtube-nocookie.com/embed/${id}`,
  ])
    assert.deepEqual(parseYouTubeReference(url), invalid, url);
});

test("the parser still rebuilds only an id and a start from the www embed URL", () => {
  const parsed = parseYouTubeReference(
    `https://www.youtube-nocookie.com/embed/${id}?start=5&autoplay=1&rel=0&origin=https://evil.test`,
  );
  assert.deepEqual(parsed, { ok: true, video: { id, start: 5 } });
});
