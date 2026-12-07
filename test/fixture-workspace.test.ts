import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

const repo = `${import.meta.dirname}/..`;

test("after fixture:workspace's lines, lazy-pundit runs the repo's CLI, not an installed release", () => {
  const run = spawnSync(
    "bash",
    [
      "-c",
      'set -euo pipefail; eval "$(node scripts/fixture-workspace.ts 8)"; type -t lazy-pundit; lazy-pundit revise --help | head -1',
    ],
    { cwd: repo, encoding: "utf8" },
  );
  expect(run.stderr).toBe("");
  expect(run.stdout.split("\n").slice(0, 2)).toEqual([
    "function",
    "Usage: lazy-pundit revise [options] <team|intro|draft> [instruction]",
  ]);
});

test("a week with no committed snapshot stops a `set -e` script at the eval, before it runs on in the repo", () => {
  const run = spawnSync(
    "bash",
    [
      "-c",
      'set -euo pipefail; eval "$(node scripts/fixture-workspace.ts 99)"; echo "ran on in $PWD"',
    ],
    { cwd: repo, encoding: "utf8" },
  );
  expect(run.status).toBe(1);
  expect(run.stdout).toBe("");
  expect(run.stderr).toBe(
    "fixture:workspace: no committed snapshot for week 99\n",
  );
});
