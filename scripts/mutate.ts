/**
 * Mutation check: changes one place in a source file (uncommitted changes
 * included), runs one test file, prints which tests went red with each one's
 * first failure line (the first five, then a count) or "survived", and puts
 * the file back, Ctrl-C included. `<old>` must occur exactly once in the
 * file. A fifth argument runs only the tests whose names match it (vitest's
 * `-t`), for a guard where one test matters. Exits 0 when the mutation goes
 * red, 1 when it survives, 2 on a usage problem, 3 when the test file didn't
 * load or no test ran (nothing was tested). While a run holds a file, another
 * run on it is refused (exit 2), naming its lock in the temp folder.
 *
 *   npm run -s mutate -- src/sleeper/fetcher.ts '<old>' '<new>' test/fetch-sleeper.test.ts ['<test name>']
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Report, verdict } from "./mutate-verdict.ts";

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

const [file, oldText, newText, testFile, testName] = process.argv.slice(2);
if (
  file === undefined ||
  oldText === undefined ||
  newText === undefined ||
  testFile === undefined
) {
  stop(
    "usage: npm run -s mutate -- <src-file> <old> <new> <test-file> [<test name>]",
  );
}

// A second run on the same file would read this run's mutation as the
// original and put it back afterwards, so one run per file at a time. The
// lock is taken before the read and goes on any exit.
const lock = join(
  tmpdir(),
  `lazy-pundit-mutate-${resolve(file).replaceAll(/[/\\:]/g, "_")}.lock`,
);
try {
  writeFileSync(lock, String(process.pid), { flag: "wx" });
} catch {
  stop(
    `another mutate is running on ${file}: wait for it to finish (a run in the background reports when it does), or delete ${lock} if none is running`,
  );
}
process.on("exit", () => rmSync(lock, { force: true }));

const original = readFileSync(file, "utf8");
const count = original.split(oldText).length - 1;
if (count !== 1) stop(`<old> occurs ${count} times in ${file}, not once`);

const out = mkdtempSync(join(tmpdir(), "lazy-pundit-mutate-"));
// The file may have uncommitted changes, so git can't restore it. If this
// process is killed before the finally, this copy is the way back.
const backup = join(out, "original");
writeFileSync(backup, original);
console.error(`a copy of ${file} is at ${backup} until the run ends`);
// The test run gets Ctrl-C too; this keeps us alive to reach the finally.
// The handler itself only runs after spawnSync returns, so the run's own
// exit says whether it was interrupted.
process.on("SIGINT", () => {});
let interrupted = false;

// Nothing in the try may exit the process, or the finally never runs.
let report: Report | undefined;
try {
  writeFileSync(
    file,
    original.replace(oldText, () => newText),
  );
  const outputFile = join(out, "report.json");
  const run = spawnSync(
    "npx",
    [
      "vitest",
      "run",
      testFile,
      "--reporter=json",
      `--outputFile=${outputFile}`,
      ...(testName === undefined ? [] : ["-t", testName]),
    ],
    { stdio: "ignore" },
  );
  interrupted = run.signal === "SIGINT" || run.status === 130;
  try {
    report = JSON.parse(readFileSync(outputFile, "utf8"));
  } catch {
    report = undefined;
  }
} finally {
  writeFileSync(file, original);
  rmSync(out, { recursive: true, force: true });
}
if (interrupted) stop(`interrupted; ${file} is back as it was`);
if (report === undefined) {
  stop("vitest wrote no report; run the test file by hand to see why");
}

const { lines, code } = verdict(report);
for (const line of lines) console.log(line);
process.exit(code);
