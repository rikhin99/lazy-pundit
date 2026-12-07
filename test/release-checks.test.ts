import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkRelease } from "../scripts/release-checks.ts";
import { gitFreeEnv } from "./support/git-env.ts";

const CHANGELOG = `# Changelog

## 1.2.3

- A fix testers notice.

## 1.2.2

- An older fix.
`;

/** A marketplace whose ref names the last release. */
const STALE_REF = {
  ".claude-plugin/marketplace.json": JSON.stringify({
    plugins: [{ source: { ref: "v1.2.2" } }],
  }),
};

/** Runs git in `repo`, outside any git hook running the suite. */
function git(repo: string, ...args: string[]) {
  const result = spawnSync("git", args, {
    cwd: repo,
    env: gitFreeEnv,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(result.stderr);
}

/**
 * A temp repo on `main` ready to release 1.2.3, with one commit holding
 * package.json, the marketplace and CHANGELOG.md; `files` replaces any of
 * them (by path) before the commit.
 */
function readyRepo(files: Record<string, string> = {}): string {
  const repo = mkdtempSync(join(tmpdir(), "lazy-pundit-release-checks-"));
  const all = {
    "package.json": JSON.stringify({ name: "x", version: "1.2.3" }),
    ".claude-plugin/marketplace.json": JSON.stringify({
      plugins: [{ source: { ref: "v1.2.3" } }],
    }),
    "CHANGELOG.md": CHANGELOG,
    ...files,
  };
  mkdirSync(join(repo, ".claude-plugin"));
  for (const [path, text] of Object.entries(all))
    writeFileSync(join(repo, path), text);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", ".");
  git(
    repo,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-q",
    "-m",
    "c",
  );
  return repo;
}

/** A ready repo with a file the tree doesn't track. */
function dirtyRepo(files: Record<string, string> = {}): string {
  const repo = readyRepo(files);
  writeFileSync(join(repo, "stray.txt"), "x");
  return repo;
}

describe("checkRelease", () => {
  test("a ready repo returns the CHANGELOG entry's text and no refusal", () => {
    expect(checkRelease(readyRepo(), "1.2.3", gitFreeEnv)).toEqual({
      notes: "- A fix testers notice.",
    });
  });

  test("a dirty tree is refused", () => {
    expect(checkRelease(dirtyRepo(), "1.2.3", gitFreeEnv)).toEqual({
      refusal: "the working tree has changes",
    });
  });

  test("another branch is refused", () => {
    const repo = readyRepo();
    git(repo, "checkout", "-q", "-b", "other");
    expect(checkRelease(repo, "1.2.3", gitFreeEnv)).toEqual({
      refusal: "on other, not main",
    });
  });

  test("a package.json version that isn't the one given is refused", () => {
    expect(checkRelease(readyRepo(), "1.2.4", gitFreeEnv)).toEqual({
      refusal: "package.json is 1.2.3, not 1.2.4",
    });
  });

  test("a stale marketplace ref is refused", () => {
    expect(checkRelease(readyRepo(STALE_REF), "1.2.3", gitFreeEnv)).toEqual({
      refusal: ".claude-plugin/marketplace.json's ref is v1.2.2, not v1.2.3",
    });
  });

  test("a marketplace with no ref is refused", () => {
    const repo = readyRepo({
      ".claude-plugin/marketplace.json": JSON.stringify({
        plugins: [{ source: {} }],
      }),
    });
    expect(checkRelease(repo, "1.2.3", gitFreeEnv)).toEqual({
      refusal: ".claude-plugin/marketplace.json's ref is unset, not v1.2.3",
    });
  });

  test("an existing tag is refused", () => {
    const repo = readyRepo();
    git(repo, "tag", "v1.2.3");
    expect(checkRelease(repo, "1.2.3", gitFreeEnv)).toEqual({
      refusal: "tag v1.2.3 already exists",
    });
  });

  test("a CHANGELOG.md with no entry for the version is refused", () => {
    const repo = readyRepo({ "CHANGELOG.md": "# Changelog\n\n## 1.2.2\n" });
    expect(checkRelease(repo, "1.2.3", gitFreeEnv)).toEqual({
      refusal: 'CHANGELOG.md has no "## 1.2.3" entry',
    });
  });

  test("of two refusals, the earlier check's is returned", () => {
    expect(checkRelease(dirtyRepo(STALE_REF), "1.2.3", gitFreeEnv)).toEqual({
      refusal: "the working tree has changes",
    });
  });
});
