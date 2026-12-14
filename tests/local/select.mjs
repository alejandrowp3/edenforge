// Which suites CI runs. Changed paths arrive on stdin, one per line; the JSON list goes to stdout.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * Only when nothing but suite files (and Markdown) changed are the other suites skipped: no suite imports another.
 * Application code is shared between the families, so any other change, or no change list at all, runs everything.
 */
export function selectSuites(changed, all) {
  const relevant = changed.filter((path) => path && !path.endsWith(".md"));
  const own = all.filter((name) => relevant.includes(`tests/${name}.integration.ts`));
  return relevant.length > 0 && own.length === relevant.length ? own : all;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const all = JSON.parse(readFileSync(new URL("./suites.json", import.meta.url), "utf8"));
  console.log(JSON.stringify(selectSuites(readFileSync(0, "utf8").split(/\r?\n/), all)));
}
