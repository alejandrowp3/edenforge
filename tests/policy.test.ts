import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  contactEmail,
  linkTokenOf,
  readReference,
  reportKind,
  reportReference,
} from "../src/features/policy/contact.ts";

const token = "Ab3_-".repeat(6) + "Zz";

test("no contact address is published unless the owner configured a valid one", () => {
  assert.equal(contactEmail(undefined), null);
  assert.equal(contactEmail(""), null);
  assert.equal(contactEmail("not an address"), null);
  assert.equal(contactEmail(" owner@example.test "), "owner@example.test");
  for (const file of ["privacy", "guidelines", "contact"]) {
    const source = readFileSync(
      new URL(`../src/app/(policy)/${file}/page.tsx`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(source, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, file);
  }
});

test("a report reference is the stored digest of the link token and never the token", async () => {
  assert.equal(token.length, 32);
  const reference = await reportReference("team", token);
  const digest = createHash("sha256").update(token).digest("hex");
  assert.equal(reference, `team-${digest}`);
  assert.ok(!reference.includes(token));
  assert.equal(readReference(`#ref=${reference}`), reference);
});

test("only the three shared pages and their hosted tokens produce a reference", () => {
  assert.equal(reportKind("/s"), "collection");
  assert.equal(reportKind("/t"), "team");
  assert.equal(reportKind("/r"), "request");
  assert.equal(reportKind("/teams"), null);
  assert.equal(linkTokenOf(`#s=${token}`), token);
  assert.equal(linkTokenOf(`#r=${token}`), token);
  assert.equal(linkTokenOf(`#collection=1.${token}`), null);
  assert.equal(linkTokenOf(`#s=${token}x`), null);
  assert.equal(linkTokenOf(""), null);
});

test("the contact page accepts only a well-formed reference", () => {
  const hex = "a".repeat(64);
  assert.equal(readReference(`#ref=request-${hex}`), `request-${hex}`);
  assert.equal(readReference(`#ref=other-${hex}`), null);
  assert.equal(readReference(`#ref=team-${hex.slice(1)}`), null);
  assert.equal(readReference(`#ref=team-${hex}<script>`), null);
  assert.equal(readReference(`#s=${token}`), null);
});
