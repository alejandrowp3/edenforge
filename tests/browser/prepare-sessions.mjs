// Creates synthetic development Auth sessions for the browser regressions.
// Usage: node --env-file=.env.neon-development.local tests/browser/prepare-sessions.mjs
// Needs EDENFORGE_TEST_AUTH_URL (development Auth on edenforge_test). Writes owner-only
// storage states to .playwright-cli/ (git-ignored). Accounts are random and synthetic.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const base = new URL(process.env.EDENFORGE_TEST_AUTH_URL ?? "about:blank");
assert.ok(
  base.hostname.endsWith(".neon.tech") &&
    base.pathname.startsWith("/edenforge_test/"),
  "Use development Auth on edenforge_test.",
);
await mkdir(".playwright-cli", { recursive: true });
const labels = ["A", "B", "account-A", "account-B"];
for (const label of labels) {
  const response = await fetch(base.href.replace(/\/$/, "") + "/sign-up/email", {
    method: "POST",
    headers: { Origin: base.origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: `Browser Traveller ${label}`,
      email: `browser-${randomUUID()}@example.com`,
      password: randomBytes(24).toString("hex"),
    }),
  });
  assert.ok(response.ok, `Synthetic sign-up failed: ${response.status}`);
  const line = response.headers
    .getSetCookie()
    .find((entry) => /\.session_token=/.test(entry));
  assert.ok(line, "No session cookie returned.");
  const pair = line.split(";")[0];
  const split = pair.indexOf("=");
  await writeFile(
    `.playwright-cli/remediation-${label}.json`,
    JSON.stringify({
      cookies: [
        {
          name: pair.slice(0, split),
          value: pair.slice(split + 1),
          domain: "localhost",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
        },
      ],
      origins: [],
    }),
    { mode: 0o600 },
  );
}
console.log(`Prepared ${labels.length} synthetic sessions.`);
