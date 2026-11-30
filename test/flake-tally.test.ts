import { describe, expect, test } from "vitest";
import { flakeArgs, tally } from "../scripts/flake-tally.ts";
import type { Report } from "../scripts/mutate-verdict.ts";

const root = "/repo";

/** A report of one test file at `/repo/test/a.test.ts`, each test given as [name, status, first failure line]. */
const report = (
  tests: [string, string, string?][],
  file = "test/a.test.ts",
): Report => ({
  testResults: [
    {
      name: `${root}/${file}`,
      status: tests.some(([, s]) => s === "failed") ? "failed" : "passed",
      assertionResults: tests.map(([fullName, status, message]) => ({
        fullName,
        status,
        failureMessages:
          message === undefined ? [] : [`${message}\n    at somewhere`],
      })),
    },
  ],
});

const usage =
  "usage: npm run -s flake -- [--rounds <n>] [--parallel <n>] <vitest args>...";

describe("a flake check's arguments", () => {
  test("counts default to 3 rounds of 4, and the rest goes to vitest", () => {
    expect(flakeArgs(["test/a.test.ts", "-t", "saves once"])).toEqual({
      rounds: 3,
      parallel: 4,
      vitest: ["test/a.test.ts", "-t", "saves once"],
    });
  });

  test("--rounds and --parallel come first, in either order", () => {
    expect(
      flakeArgs(["--parallel", "8", "--rounds", "5", "test/a.test.ts"]),
    ).toEqual({ rounds: 5, parallel: 8, vitest: ["test/a.test.ts"] });
  });

  test("no vitest arguments shows the usage, since vitest would run the whole suite", () => {
    expect(flakeArgs(["--rounds", "2"])).toEqual({ problem: usage });
  });

  test.each([["0"], ["1.5"], ["four"]])(
    "a count of %s is refused, naming its flag",
    (count) => {
      expect(flakeArgs(["--parallel", count, "test/a.test.ts"])).toEqual({
        problem: `--parallel takes a whole number from 1 up; ${usage}`,
      });
    },
  );
});

describe("a flake run's tally", () => {
  test("runs that all pass give one line and exit 0", () => {
    expect(
      tally(
        [
          { label: "1-1", report: report([["saves once", "passed"]]) },
          { label: "1-2", report: report([["saves once", "passed"]]) },
        ],
        root,
      ),
    ).toEqual({ lines: ["2 runs: all passed"], code: 0 });
  });

  test("a red test is counted across runs, with each first failure line counted and the runs it failed in, most often red first", () => {
    expect(
      tally(
        [
          {
            label: "1-1",
            report: report([
              ["saves once", "passed"],
              ["frees the port", "failed", "AssertionError: expected false"],
            ]),
          },
          {
            label: "1-2",
            report: report([
              ["saves once", "failed", "Error: no reload notice"],
              ["frees the port", "passed"],
            ]),
          },
          {
            label: "2-1",
            report: report([
              ["saves once", "failed", "AssertionError: expected 2 to be 1"],
              ["frees the port", "passed"],
            ]),
          },
          {
            label: "2-2",
            report: report([
              ["saves once", "failed", "AssertionError: expected 2 to be 1"],
              ["frees the port", "passed"],
            ]),
          },
        ],
        root,
      ),
    ).toEqual({
      lines: [
        "4 runs: 4 with a red test",
        "  3× test/a.test.ts > saves once (runs 1-2, 2-1, 2-2)",
        "      2× AssertionError: expected 2 to be 1",
        "      1× Error: no reload notice",
        "  1× test/a.test.ts > frees the port (runs 1-1)",
        "      1× AssertionError: expected false",
      ],
      code: 1,
    });
  });

  test("a run with no report, or a test file that didn't load, is named apart and exits 3 when nothing went red", () => {
    expect(
      tally(
        [
          { label: "1-1", report: undefined },
          {
            label: "1-2",
            report: {
              testResults: [
                {
                  name: `${root}/test/b.test.ts`,
                  status: "failed",
                  message: "SyntaxError: Unexpected token\n  at b.test.ts:3",
                  assertionResults: [],
                },
              ],
            },
          },
          { label: "1-3", report: report([["saves once", "passed"]]) },
        ],
        root,
      ),
    ).toEqual({
      lines: [
        "3 runs: 2 with a problem",
        "  1× no report: see the run's log (runs 1-1)",
        "  1× test/b.test.ts didn't load (runs 1-2)",
        "      1× SyntaxError: Unexpected token",
      ],
      code: 3,
    });
  });

  test("a red test beside a run with no report exits 1", () => {
    expect(
      tally(
        [
          { label: "1-1", report: undefined },
          {
            label: "1-2",
            report: report([["saves once", "failed", "Error: timed out"]]),
          },
        ],
        root,
      ).code,
    ).toBe(1);
  });
});
