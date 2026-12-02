/**
 * Mutation check: changes one place in a source file (uncommitted changes
 * included), runs one test file, prints which tests went red with each one's
 * first failure line (the first five, then a count) or "survived", and puts
 * the file back, Ctrl-C, SIGTERM and SIGHUP included (each stops the test
 * run; SIGKILL can't be caught: the file stays mutated, the lock stays, and
 * the backup it prints at the start is the way back). `<old>` must occur
 * exactly once in the file. A fifth argument runs only the tests whose names
 * match it (vitest's `--testNamePattern`, so a name may start with `--`), for
 * a guard where one test matters. A test run that runs past the time limit,
 * `LAZY_PUNDIT_MUTATE_LIMIT` seconds (240 when unset or empty, under the Bash
 * tool's 300; at most 2147483), is stopped.
 * Exits 0 when the mutation goes red, 1 when it survives, 2 on a usage problem
 * or when stopped by a signal, 3 when the test file didn't load, no test ran
 * or the run ran past the time limit (nothing was tested).
 * While a run holds a file, another run on it is refused (exit 2), naming its
 * lock in the temp folder.
 *
 *   npm run -s mutate -- src/sleeper/fetcher.ts '<old>' '<new>' test/fetch-sleeper.test.ts ['<test name>']
 */
import { type ChildProcess, spawn } from "node:child_process";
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
const limitText = process.env.LAZY_PUNDIT_MUTATE_LIMIT || "240";
const limit = Number(limitText);
// A timer past 2^31 - 1 ms fires at once.
if (!(limit > 0 && limit <= 2147483)) {
  stop(
    `LAZY_PUNDIT_MUTATE_LIMIT is ${limitText}, not a number of seconds above 0 and up to 2147483`,
  );
}

// The test run is its own process group, so a signal or the time limit
// stops all of it (npx, vitest and its workers) and these handlers keep us
// alive to reach the finally. A terminal's Ctrl-C or hangup reaches only
// us, and we pass it on. They go in before the lock is taken, so no signal
// we catch can leave it behind.
let stoppedBy: "SIGINT" | "SIGTERM" | "SIGHUP" | "limit" | undefined;
let run: ChildProcess | undefined;
function stopRun(reason: NonNullable<typeof stoppedBy>) {
  stoppedBy ??= reason;
  if (run?.pid === undefined) return;
  try {
    process.kill(-run.pid, "SIGKILL");
  } catch {
    run.kill("SIGKILL");
  }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => stopRun(signal));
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

// Nothing in the try may exit the process, or the finally never runs.
let report: Report | undefined;
try {
  writeFileSync(
    file,
    original.replace(oldText, () => newText),
  );
  const outputFile = join(out, "report.json");
  const child = spawn(
    "npx",
    [
      "vitest",
      "run",
      testFile,
      "--reporter=json",
      `--outputFile=${outputFile}`,
      // One argument, so a name that starts with `--` isn't read as a flag.
      ...(testName === undefined ? [] : [`--testNamePattern=${testName}`]),
    ],
    { stdio: "ignore", detached: true },
  );
  // The handlers run only once we await, so a signal sent during the
  // mutation's write finds the run already here to stop.
  run = child;
  const timer = setTimeout(() => stopRun("limit"), limit * 1000);
  await new Promise<void>((done) => {
    child.on("close", () => done());
    child.on("error", () => done());
  });
  clearTimeout(timer);
  try {
    report = JSON.parse(readFileSync(outputFile, "utf8"));
  } catch {
    report = undefined;
  }
} finally {
  writeFileSync(file, original);
  rmSync(out, { recursive: true, force: true });
}
if (stoppedBy === "SIGINT") stop(`interrupted; ${file} is back as it was`);
if (stoppedBy === "limit") {
  console.error(
    `the test run ran past ${limit}s and was stopped; ${file} is back as it was`,
  );
  process.exit(3);
}
if (stoppedBy !== undefined) {
  stop(`stopped by ${stoppedBy}; ${file} is back as it was`);
}
if (report === undefined) {
  stop("vitest wrote no report; run the test file by hand to see why");
}

const { lines, code } = verdict(report);
for (const line of lines) console.log(line);
process.exit(code);
