import assert from "node:assert/strict";
import test from "node:test";
import {
  lastAtOrAbove,
  letterStore,
} from "../src/features/collection/letter-tracking.ts";

test("N1-D: the section under the line is found with a few reads, as the full scan found it", () => {
  const tops = [-900, -400, 10, 79, 81, 600, 1400];
  const scan = (line: number) =>
    tops.reduce((found, top, index) => (top <= line ? index : found), -1);
  for (const line of [-1000, -900, 0, 10, 80, 81, 2000]) {
    let reads = 0;
    const found = lastAtOrAbove(tops.length, (i) => (reads++, tops[i]), line);
    assert.equal(found, scan(line), `line ${line}`);
    assert.ok(reads <= 3, `line ${line}: ${reads} reads`);
  }
  assert.equal(
    lastAtOrAbove(0, () => 0, 80),
    -1,
  );
});

test("N1-D: the letter store notifies only real changes", () => {
  const store = letterStore("A");
  let calls = 0;
  const stop = store.subscribe(() => calls++);
  store.set("A");
  store.set("B");
  store.set("B");
  store.set("Z");
  assert.equal(store.get(), "Z");
  assert.equal(calls, 2);
  stop();
  store.set("C");
  assert.equal(calls, 2);
});
