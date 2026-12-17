import assert from "node:assert/strict";
import test from "node:test";
import {
  lastAtOrAbove,
  letterStore,
  onScreenBelow,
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

test("N1-D R1: at the end of the list a chosen letter is kept only while its section shows below the toolbar", () => {
  const line = 80;
  const height = 844;
  // Z cannot reach the toolbar line but is on screen: kept.
  assert.equal(onScreenBelow({ top: 300, bottom: 900 }, line, height), true);
  // Its heading just under the toolbar: kept.
  assert.equal(onScreenBelow({ top: 70, bottom: 500 }, line, height), true);
  // A fast manual scroll left the section entirely above the viewport (its top is still "less than the height"):
  // not kept, the position decides.
  assert.equal(
    onScreenBelow({ top: -2400, bottom: -1200 }, line, height),
    false,
  );
  // Only its last pixels hide under the toolbar: not kept.
  assert.equal(onScreenBelow({ top: -500, bottom: 60 }, line, height), false);
  // Below the bottom edge: not kept.
  assert.equal(onScreenBelow({ top: 900, bottom: 1400 }, line, height), false);
});
