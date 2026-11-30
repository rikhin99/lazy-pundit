import { relative } from "node:path";
import type { Report } from "./mutate-verdict.ts";

/** How `npm run flake` is called, for its usage message. */
export const FLAKE_USAGE =
  "usage: npm run -s flake -- [--rounds <n>] [--parallel <n>] <vitest args>...";

/**
 * A flake check's arguments: `--rounds` (3 unless given) and `--parallel` (4)
 * first, then vitest's own, of which there must be at least one, so a check
 * never runs the whole suite by accident. A problem gives the message to stop
 * with.
 */
export function flakeArgs(
  argv: string[],
):
  | { rounds: number; parallel: number; vitest: string[] }
  | { problem: string } {
  const args = [...argv];
  const counts = { "--rounds": 3, "--parallel": 4 };
  while (args[0] === "--rounds" || args[0] === "--parallel") {
    const flag = args[0];
    const value = Number(args[1]);
    if (!Number.isInteger(value) || value < 1) {
      return {
        problem: `${flag} takes a whole number from 1 up; ${FLAKE_USAGE}`,
      };
    }
    counts[flag] = value;
    args.splice(0, 2);
  }
  if (args.length === 0) return { problem: FLAKE_USAGE };
  return {
    rounds: counts["--rounds"],
    parallel: counts["--parallel"],
    vitest: args,
  };
}

/** One run of a flake check: its label (`<round>-<slot>`, its log's name) and vitest's report, undefined when it wrote none. */
export interface FlakeRun {
  label: string;
  report: Report | undefined;
}

/** One way runs went wrong: a red test, a test file that didn't load, or no report. */
interface Problem {
  name: string;
  runs: string[];
  messages: Map<string, number>;
}

/**
 * A flake check's tally: the lines to print and the exit code. Each red test
 * is counted across the runs, most often red first, with the runs it went red
 * in and each first failure line counted. A test file that didn't load and a
 * run with no report are counted the same way. Exits 0 when every run passed,
 * 1 when a test went red, 3 when nothing went red but a run tested nothing.
 */
export function tally(
  runs: FlakeRun[],
  root: string,
): { lines: string[]; code: number } {
  const problems = new Map<string, Problem>();
  const note = (name: string, label: string, message?: string) => {
    const problem: Problem = problems.get(name) ?? {
      name,
      runs: [],
      messages: new Map(),
    };
    problems.set(name, problem);
    problem.runs.push(label);
    if (message !== undefined) {
      const line = message.split("\n")[0] ?? "";
      problem.messages.set(line, (problem.messages.get(line) ?? 0) + 1);
    }
  };
  const red = new Set<string>();
  const troubled = new Set<string>();
  for (const { label, report } of runs) {
    if (report === undefined) {
      note("no report: see the run's log", label);
      troubled.add(label);
      continue;
    }
    for (const file of report.testResults) {
      const path = relative(root, file.name);
      if (file.status === "failed" && file.assertionResults.length === 0) {
        note(`${path} didn't load`, label, file.message ?? "");
        troubled.add(label);
      }
      for (const test of file.assertionResults) {
        if (test.status !== "failed") continue;
        note(`${path} > ${test.fullName}`, label, test.failureMessages?.[0]);
        red.add(label);
      }
    }
  }
  if (problems.size === 0) {
    return { lines: [`${runs.length} runs: all passed`], code: 0 };
  }
  const problemOnly = [...troubled].filter((label) => !red.has(label)).length;
  const counts = [
    ...(red.size > 0 ? [`${red.size} with a red test`] : []),
    ...(problemOnly > 0 ? [`${problemOnly} with a problem`] : []),
  ];
  const byCount = <T>(entries: T[], count: (entry: T) => number) =>
    entries
      .map((entry, i) => ({ entry, i }))
      .sort((a, b) => count(b.entry) - count(a.entry) || a.i - b.i)
      .map(({ entry }) => entry);
  return {
    lines: [
      `${runs.length} runs: ${counts.join(", ")}`,
      ...byCount([...problems.values()], (p) => p.runs.length).flatMap((p) => [
        `  ${p.runs.length}× ${p.name} (runs ${p.runs.join(", ")})`,
        ...byCount([...p.messages], ([, n]) => n).map(
          ([line, n]) => `      ${n}× ${line}`,
        ),
      ]),
    ],
    code: red.size > 0 ? 1 : 3,
  };
}
