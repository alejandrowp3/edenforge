import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyOutcome,
  failureCode,
} from "../src/features/strategy-requests/commands.ts";
import { strategyErrorMessages } from "../src/features/strategy-requests/api.ts";
import { parseTakedownTarget } from "../src/server/strategy-requests/takedown-target.ts";

const id = "0193b6f2-7c1a-7d2e-9f00-0123456789ab";

test("P10-A takedown: one explicit UUIDv7 request id and one explicit action", () => {
  assert.deepEqual(parseTakedownTarget(id, "close"), {
    requestId: id,
    action: "close",
  });
  assert.deepEqual(parseTakedownTarget(id, "delete").action, "delete");
  for (const bad of [
    undefined,
    "",
    "*",
    "%",
    id.toUpperCase(),
    "0193b6f2-7c1a-4d2e-9f00-0123456789ab", // UUIDv4
    id + " ",
    `${id},${id}`,
    "0193b6f2-7c1a-7d2e-1f00-0123456789ab", // bad variant
  ])
    assert.throws(
      () => parseTakedownTarget(bad, "delete"),
      /invalid-request-id/,
    );
  for (const bad of [undefined, "", "purge", "DELETE", "close ", "reopen"])
    assert.throws(() => parseTakedownTarget(id, bad), /invalid-action/);
});

test("P10-A F-P10A-2: an edge 429 without a JSON body reads as rate-limited", () => {
  // readFailure (client.ts) is failureCode over the parsed `error` field.
  const code = failureCode(undefined, 429);
  assert.equal(code, "rate-limited");
  assert.deepEqual(classifyOutcome({ status: 429, code }), {
    kind: "rejected",
    code: "rate-limited",
    review: false,
  });
  assert.match(strategyErrorMessages["rate-limited"], /Too many attempts/);
  // The API's own codes win, at 429 and elsewhere; other bodiless answers stay unexpected.
  assert.equal(failureCode("quota-exceeded", 429), "quota-exceeded");
  assert.equal(failureCode(undefined, 502), "unexpected");
  assert.equal(failureCode(undefined, 400), "unexpected");
});
