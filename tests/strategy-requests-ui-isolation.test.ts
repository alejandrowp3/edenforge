import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = join(import.meta.dirname, "..");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

test("the visual laboratory is not in the application route tree", () => {
  const tracked = execFileSync("git", ["ls-files", "src"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.ok(!/ui-lab/i.test(tracked), "no tracked src file mentions ui-lab");
  assert.ok(
    readFileSync(join(root, ".gitignore"), "utf8").includes("/src/app/ui-lab/"),
    "generated route is git-ignored",
  );
});

test("a leftover generated route is only ever one the runner marked", () => {
  const dir = join(root, "src/app/ui-lab");
  if (existsSync(dir))
    assert.ok(
      existsSync(join(dir, ".generated-by-ui-lab")),
      "src/app/ui-lab exists without the runner marker",
    );
});

test("application source never imports test code or fixtures", () => {
  const offenders = walk(join(root, "src"))
    .filter((file) => /\.(tsx?|mjs|js)$/.test(file))
    .filter((file) => !file.includes(`${join("src", "app", "ui-lab")}`))
    .filter((file) =>
      /from\s+["'][^"']*(\/tests\/|tests\/fixtures)/.test(
        readFileSync(file, "utf8"),
      ),
    );
  assert.deepEqual(offenders, []);
});

test("the laboratory templates are not compiled and the runner cleans up", () => {
  const templates = readdirSync(join(root, "tests/ui-lab"));
  assert.ok(templates.length > 0);
  assert.ok(templates.every((name) => name.endsWith(".template")));
  const runner = readFileSync(
    join(root, "tests/browser/run-strategy-ui-lab.mjs"),
    "utf8",
  );
  assert.ok(/finally\s*{[\s\S]*cleanup\(\)/.test(runner), "cleanup in finally");
  assert.ok(runner.includes("generated-by-ui-lab"));
});
