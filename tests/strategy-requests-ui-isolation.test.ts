import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
// The generated-file helper is plain ESM shared with the runner; load it without a type declaration.
const generated = (await import(
  pathToFileURL(join(root, "tests/browser/ui-lab-generated.mjs")).href
)) as {
  generate: (root: string) => string[];
  cleanup: (root: string) => void;
  paths: (root: string) => { target: string; dir: string; marker: string };
};
/** A scratch checkout with only what the generator needs. */
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "ef-ui-lab-"));
  cpSync(join(root, "tests/ui-lab"), join(dir, "tests/ui-lab"), {
    recursive: true,
  });
  mkdirSync(join(dir, "src/app"), { recursive: true });
  return dir;
}

test("the visual laboratory is not in the application route tree", () => {
  const tracked = execFileSync("git", ["ls-files", "src"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.ok(!/ui-lab/i.test(tracked), "no tracked src file mentions ui-lab");
  assert.ok(
    read(".gitignore").includes("/src/app/ui-lab/"),
    "generated route is git-ignored",
  );
});

test("application source never imports test code or fixtures", () => {
  const offenders = walk(join(root, "src"))
    .filter((file) => /\.(tsx?|mjs|js)$/.test(file))
    .filter((file) => !file.includes(join("src", "app", "ui-lab")))
    .filter((file) =>
      /from\s+["'][^"']*(\/tests\/|tests\/fixtures)/.test(
        readFileSync(file, "utf8"),
      ),
    );
  assert.deepEqual(offenders, []);
});

test("the templates are not compiled and the generated page is development-only", () => {
  const templates = readdirSync(join(root, "tests/ui-lab"));
  assert.ok(templates.length > 0);
  assert.ok(templates.every((name) => name.endsWith(".template")));
  const page = read("tests/ui-lab/page.tsx.template");
  const gate = page.indexOf("notFound()");
  assert.ok(gate > 0, "page calls notFound()");
  assert.ok(
    /process\.env\.NODE_ENV === "production"/.test(page),
    "production is refused unconditionally",
  );
  assert.ok(
    /process\.env\.EDENFORGE_UI_LAB !== "1"/.test(page),
    "needs the runner's explicit switch",
  );
  assert.ok(
    gate < page.indexOf("await searchParams") &&
      gate < page.indexOf("<StrategyRequestsLab"),
    "the gate runs before anything is rendered",
  );
  assert.ok(page.includes('dynamic = "force-dynamic"'));
});

test("the release build refuses to run while generated lab files are on disk", () => {
  const script = join(root, "scripts/assert-no-ui-lab.mjs");
  const clean = scratch();
  try {
    assert.equal(
      spawnSync(process.execPath, [script, clean]).status,
      0,
      "clean checkout builds",
    );
    mkdirSync(join(clean, "src/app/ui-lab/strategy-requests"), {
      recursive: true,
    });
    const blocked = spawnSync(process.execPath, [script, clean], {
      encoding: "utf8",
    });
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /Refusing to build/);
  } finally {
    rmSync(clean, { recursive: true, force: true });
  }
  const scripts = JSON.parse(read("package.json")).scripts as Record<
    string,
    string
  >;
  assert.match(
    scripts.build!,
    /^node scripts\/assert-no-ui-lab\.mjs && next build$/,
    "build runs the guard first",
  );
});

test("generation is marked and cleanup removes only the files it generated", () => {
  const dir = scratch();
  try {
    const files = generated.generate(dir);
    const { target, marker } = generated.paths(dir);
    assert.equal(files.length, 3);
    assert.ok(files.every(existsSync) && existsSync(marker));
    // A leftover from an interrupted run is replaced, not duplicated.
    assert.equal(generated.generate(dir).length, 3);
    // Someone's own file in the same directory survives cleanup, and so does its directory.
    const foreign = join(target, "strategy-requests", "notes.txt");
    writeFileSync(foreign, "mine");
    generated.cleanup(dir);
    assert.ok(existsSync(foreign), "foreign file untouched");
    assert.ok(
      files.every((file) => !existsSync(file)),
      "generated files gone",
    );
    assert.ok(!existsSync(marker), "marker gone");
    // With nothing foreign left the directories disappear too.
    rmSync(foreign);
    generated.generate(dir);
    generated.cleanup(dir);
    assert.ok(!existsSync(target), "no directory left behind");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generation refuses a directory it did not create", () => {
  const dir = scratch();
  try {
    const mine = join(dir, "src/app/ui-lab/keep.txt");
    mkdirSync(join(dir, "src/app/ui-lab"), { recursive: true });
    writeFileSync(mine, "someone's work");
    assert.throws(
      () => generated.generate(dir),
      /not generated by this runner/,
    );
    assert.equal(readFileSync(mine, "utf8"), "someone's work");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the runner has scoped cleanup and no recursive delete or broad process kill", () => {
  const runner = read("tests/browser/run-strategy-ui-lab.mjs");
  const shared = read("tests/browser/ui-lab-generated.mjs");
  assert.ok(
    /try\s*{[\s\S]*}\s*finally\s*{\s*finish\(\)/.test(runner),
    "cleanup in finally",
  );
  assert.ok(/EDENFORGE_UI_LAB:\s*"1"/.test(runner), "sets the switch itself");
  assert.ok(/portInUse\(port\)/.test(runner), "refuses a busy port");
  for (const source of [runner, shared]) {
    assert.ok(
      !/recursive:\s*true,\s*force:\s*true/.test(
        source.replace(/mkdirSync\([^)]*\)/g, ""),
      ),
      "no recursive delete",
    );
    assert.ok(
      !/pkill|killall|taskkill\s+\/im/i.test(source),
      "no name-based kill",
    );
  }
  assert.ok(
    /\/pid",\s*String\(child\.pid\)/.test(shared),
    "kills only its own pid",
  );
  assert.ok(
    read("docs/strategy-requests-ui-foundation.md").includes(
      "dedicated worktree",
    ),
    "isolated worktree requirement documented",
  );
});

test("the public-seam lab is generated like the first one, is development-only and shares one marker", () => {
  const page = read("tests/ui-lab/seam-page.tsx.template");
  const gate = page.indexOf("notFound()");
  assert.ok(gate > 0 && /process\.env\.NODE_ENV === "production"/.test(page));
  assert.ok(/process\.env\.EDENFORGE_UI_LAB !== "1"/.test(page));
  assert.ok(
    gate < page.indexOf("<PublicSeamLab"),
    "the gate runs before anything is rendered",
  );
  assert.ok(page.includes('dynamic = "force-dynamic"'));
  // The stand-in builder implements no workflow: it never touches storage, the network or the collection.
  const lab = read("tests/ui-lab/seam-lab.tsx.template");
  assert.ok(
    !/fetch\(|localStorage|sessionStorage|XMLHttpRequest|sendBeacon/.test(lab),
  );
  assert.ok(!/console\./.test(lab));
  const dir = scratch();
  try {
    const first = generated.generate(dir);
    const seam = (generated.generate as (r: string, s: string) => string[])(
      dir,
      "public-seam",
    );
    assert.equal(seam.length, 2);
    assert.ok([...first, ...seam].every(existsSync));
    // Cleaning one set leaves the other and the marker; cleaning the last removes the marker.
    (generated.cleanup as (r: string, s: string) => void)(dir, "public-seam");
    assert.ok(seam.every((file) => !existsSync(file)));
    assert.ok(
      first.every(existsSync) && existsSync(generated.paths(dir).marker),
    );
    generated.cleanup(dir);
    assert.ok(!existsSync(generated.paths(dir).marker));
    assert.ok(
      !existsSync(generated.paths(dir).target),
      "the directory is removed",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
