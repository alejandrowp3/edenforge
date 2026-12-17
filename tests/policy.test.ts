import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { hostedPrefix } from "../src/features/collection/hosted-share.ts";
import { requestFragment } from "../src/features/strategy-requests/api.ts";
import { teamShareFragment } from "../src/features/team-sharing/api.ts";
import {
  ownerReddit,
  ownerRedditMessageUrl,
  ownerRedditUrl,
  readReference,
  reportHref,
  reportReference,
  reportTarget,
  type ReferenceState,
} from "../src/features/policy/contact.ts";

const token = "Ab3_-".repeat(6) + "Zz";
const other = "Zz9_-".repeat(6) + "Ab";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const ready = async (pathname: string, hash: string) => {
  const target = reportTarget(pathname, hash)!;
  const state: ReferenceState = {
    key: target.key,
    status: "ready",
    reference: await reportReference(target),
  };
  return { target, state };
};

// The repository stays a development tool: the site itself neither links to it nor sends players there. Upstream
// sources on other accounts are attribution and stay.
test("nothing the site ships points at the project repository", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = dir + "/" + name;
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  const root = new URL("..", import.meta.url).pathname.replace(
    /^\/([A-Za-z]:)/,
    "$1",
  );
  for (const path of [...files(root + "src"), ...files(root + "public")])
    assert.doesNotMatch(
      readFileSync(path, "utf8"),
      /alejandrowp3|edenforge\/issues|GitHub issue|issue tracker/i,
      path,
    );
});

test("the private channel is a real Reddit username and no email address is published", () => {
  assert.match(ownerReddit, /^[A-Za-z0-9_-]{3,20}$/);
  assert.equal(ownerRedditUrl, `https://www.reddit.com/user/${ownerReddit}/`);
  assert.equal(
    new URL(ownerRedditMessageUrl).searchParams.get("to"),
    ownerReddit,
  );
  for (const file of ["privacy", "guidelines", "contact", "credits"]) {
    const source = readFileSync(
      new URL(`../src/app/(policy)/${file}/page.tsx`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(source, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, file);
  }
});

test("each hosted link kind yields the digest the server stores, read with that feature's own fragment", async () => {
  assert.equal(token.length, 32);
  for (const [pathname, fragment, kind] of [
    ["/s", hostedPrefix, "collection"],
    ["/t", teamShareFragment, "team"],
    ["/r", requestFragment, "request"],
  ] as const) {
    const target = reportTarget(pathname, fragment + token);
    assert.deepEqual(target, { kind, token, key: `${kind}:${token}` });
    const reference = await reportReference(target!);
    assert.equal(reference, `${kind}-${sha(token)}`);
    assert.ok(!reference.includes(token));
    assert.deepEqual(readReference(`#ref=${reference}`), {
      status: "ready",
      reference,
    });
  }
});

test("malformed fragments, guest snapshots and other pages have no report target", () => {
  for (const [pathname, hash] of [
    ["/s", ""],
    ["/s", "#roster"],
    ["/s", `#collection=1.${token}`],
    ["/s", `#s=${token}x`],
    ["/s", `#s=${token.slice(1)}`],
    ["/s", `#s=${token.slice(0, 31)}!`],
    ["/s", `#r=${token}`],
    ["/t", `#r=${token}`],
    ["/t", `#S=${token}`],
    ["/r", `#s=${token}`],
    ["/r", `#r=${token}&x=1`],
    ["/", `#s=${token}`],
    ["/teams", `#s=${token}`],
    ["/contact", `#s=${token}`],
  ])
    assert.equal(reportTarget(pathname, hash), null, `${pathname}${hash}`);
});

test("a reference is only ever used for the link it was computed for", async () => {
  const a = await ready("/t", teamShareFragment + token);
  const b = reportTarget("/t", teamShareFragment + other)!;
  assert.equal(
    reportHref(a.target, a.state),
    `/contact#ref=team-${sha(token)}`,
  );
  // The token changed: while the new digest is pending the link has no address at all, so neither a click,
  // a modified click nor "open in new tab" can reach Contact with the old reference or with none.
  assert.equal(reportHref(b, a.state), null);
  assert.equal(reportHref(b, null), null);
  // Same token on another page is another link.
  assert.equal(
    reportHref(reportTarget("/s", hostedPrefix + token), a.state),
    null,
  );
  // The route left the shared page.
  assert.equal(reportHref(reportTarget("/teams", ""), a.state), "/contact");
  // A late completion for the old link, stored after the new one, still cannot label the new link.
  const late: ReferenceState = { ...a.state };
  assert.equal(reportHref(b, late), null);
  const settled = await ready("/t", teamShareFragment + other);
  assert.equal(reportHref(b, settled.state), `/contact#ref=team-${sha(other)}`);
});

test("a failed digest is reported as unavailable, never as a reference", () => {
  const target = reportTarget("/r", requestFragment + token)!;
  assert.equal(
    reportHref(target, { key: target.key, status: "failed" }),
    "/contact#ref=unavailable",
  );
  assert.deepEqual(readReference("#ref=unavailable"), {
    status: "unavailable",
  });
});

test("the contact page accepts only a well-formed reference", () => {
  const hex = "a".repeat(64);
  assert.deepEqual(readReference(`#ref=request-${hex}`), {
    status: "ready",
    reference: `request-${hex}`,
  });
  assert.equal(readReference(`#ref=other-${hex}`), null);
  assert.equal(readReference(`#ref=team-${hex.slice(1)}`), null);
  assert.equal(readReference(`#ref=team-${hex}<script>`), null);
  assert.equal(readReference(`#s=${token}`), null);
  assert.equal(readReference(""), null);
});
