/**
 * Flake check: runs vitest with the given arguments (test files,
 * `--testNamePattern=<name>`: one argument, so a name may start with `--`)
 * `--parallel` copies at once, `--rounds` times over, and tallies the red
 * tests across all the runs: each with its count, the runs it went red in and
 * its first failure lines. Each run's full output (anything the code under
 * test logs to stderr included) is kept as `<round>-<slot>.log` in a folder it
 * names, for reading a failing run. Exits 0 when every run passed, 1 when a
 * test went red, 2 on a usage problem, 3 when nothing went red but a run
 * tested nothing.
 *
 *   npm run -s flake -- [--rounds 3] [--parallel 4] test/preview.test.ts ['--testNamePattern=<test name>']
 */
import { spawn } from "node:child_process";
import { mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FlakeRun, flakeArgs, tally } from "./flake-tally.ts";

const parsed = flakeArgs(process.argv.slice(2));
if ("problem" in parsed) {
  console.error(parsed.problem);
  process.exit(2);
}
const { rounds, parallel, vitest } = parsed;

const out = mkdtempSync(join(tmpdir(), "lazy-pundit-flake-"));

/** One vitest run, its output to `<label>.log` and its report read back. */
function run(label: string): Promise<FlakeRun> {
  const log = openSync(join(out, `${label}.log`), "w");
  const reportFile = join(out, `${label}.json`);
  const child = spawn(
    "npx",
    [
      "vitest",
      "run",
      ...vitest,
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${reportFile}`,
    ],
    { stdio: ["ignore", log, log] },
  );
  return new Promise((resolve) => {
    child.on("close", () => {
      let report: FlakeRun["report"];
      try {
        report = JSON.parse(readFileSync(reportFile, "utf8"));
      } catch {
        report = undefined;
      }
      resolve({ label, report });
    });
  });
}

const runs: FlakeRun[] = [];
for (let round = 1; round <= rounds; round++) {
  console.error(`round ${round} of ${rounds}: ${parallel} runs at once`);
  const slots = Array.from({ length: parallel }, (_, i) =>
    run(`${round}-${i + 1}`),
  );
  runs.push(...(await Promise.all(slots)));
}

const { lines, code } = tally(runs, process.cwd());
for (const line of lines) console.log(line);
console.log(`logs: ${out}`);
process.exit(code);
