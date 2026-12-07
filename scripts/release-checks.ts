/**
 * The checks `scripts/release.ts` runs before tagging a release, in order:
 * the working tree is clean, the branch is `main`, package.json's version is
 * the one given, so is the plugin's ref in .claude-plugin/marketplace.json
 * (`v<version>`), the tag doesn't exist, and CHANGELOG.md has a
 * `## <version>` entry. It only reads: the script prints a refusal and exits.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The first check's refusal, or the CHANGELOG entry's text when all pass. */
export type ReleaseCheck = { refusal: string } | { notes: string };

/** The text under `## <version>` in CHANGELOG.md, up to the next `## ` heading. */
function changelogEntry(
  changelog: string,
  version: string,
): string | undefined {
  const lines = changelog.split("\n");
  const heading = new RegExp(`^## ${version.replaceAll(".", "\\.")}(\\s|$)`);
  const start = lines.findIndex((l) => heading.test(l));
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
}

/** Runs the checks on the repo at `root` for releasing `version` (`x.y.z`). */
export function checkRelease(
  root: string,
  version: string,
  env: NodeJS.ProcessEnv = process.env,
): ReleaseCheck {
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const tag = `v${version}`;

  if (git(["status", "--porcelain"]) !== "")
    return { refusal: "the working tree has changes" };
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== "main") return { refusal: `on ${branch}, not main` };
  const pkg = JSON.parse(read("package.json"));
  if (pkg.version !== version)
    return { refusal: `package.json is ${pkg.version}, not ${version}` };
  const marketplace = JSON.parse(read(".claude-plugin/marketplace.json"));
  const ref = marketplace.plugins?.[0]?.source?.ref;
  if (ref !== tag)
    return {
      refusal: `.claude-plugin/marketplace.json's ref is ${ref ?? "unset"}, not ${tag}`,
    };
  if (git(["tag", "--list", tag]) !== "")
    return { refusal: `tag ${tag} already exists` };
  const notes = changelogEntry(read("CHANGELOG.md"), version);
  if (notes === undefined)
    return { refusal: `CHANGELOG.md has no "## ${version}" entry` };
  return { notes };
}
