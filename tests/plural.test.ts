import assert from "node:assert/strict";
import test from "node:test";
import { count, noun } from "../src/lib/plural.ts";

test("CF-13: labels agree with their counts", () => {
  assert.equal(count(1, "form"), "1 form");
  assert.equal(count(0, "form"), "0 forms");
  assert.equal(count(2, "awakening"), "2 awakenings");
  assert.equal(`${count(1, "form")} ${noun(1, "has", "have")}`, "1 form has");
  assert.equal(noun(3, "has", "have"), "have");
});
