import { execFileSync } from "node:child_process";
import { z } from "zod";

const sha = z.string().regex(/^[a-f0-9]{40}$/);

/**
 * The release an activation runs from, proved against the checkout.
 *
 * A 40-hex string is not evidence of anything, so a declared
 * EDENFORGE_RELEASE_SHA may only confirm what the checkout already says: it can
 * never stand in for it (F24-2a). The release must name a real commit in this
 * checkout, and the checkout must be clean, because uncommitted work is not
 * part of any release. Anything else fails closed.
 *
 * Trust limitation: this binds the activation to the operator's checkout, not
 * to the deployment that is actually serving traffic. Verifying the deployed
 * release remains a Production activation gate, and is deliberately not
 * attempted here.
 */
export function verifiedRelease(options?: {
  cwd?: string;
  declared?: string | undefined;
}) {
  const cwd = options?.cwd ?? process.cwd();
  const git = (args: string[]) => {
    try {
      return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    } catch {
      return undefined;
    }
  };
  const head = git(["rev-parse", "HEAD"]);
  if (!head)
    throw new Error(
      "Activation provenance needs a verified release: run it from the git checkout the release was built from",
    );
  const release = sha.parse(head);
  if (git(["cat-file", "-t", release]) !== "commit")
    throw new Error("The release does not name a commit in this checkout");
  const declared =
    options && "declared" in options
      ? options.declared
      : process.env.EDENFORGE_RELEASE_SHA;
  if (declared && declared !== release)
    throw new Error("EDENFORGE_RELEASE_SHA does not match the checkout");
  if (git(["status", "--porcelain"]) !== "")
    throw new Error(
      "Activate from a clean checkout: uncommitted changes are not part of any release",
    );
  return release;
}
