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
    "Usage: lazy-pundit revise [options] <team|intro> <instruction>",
  ]);
});
