/**
 * Makes a fresh Fear The Turtle workspace with a draft, for running the CLI
 * by hand. The draft is built from the committed snapshot, so nothing is
 * fetched. It prints the shell lines that enter the workspace, set the
 * week's replay and the clipboard off, so the CLI fetches nothing either and
 * leaves the clipboard alone, and set `DRAFT` to the draft's path. They also
 * define `lazy-pundit` as a shell function running this repo's `src/cli.ts`,
 * so a ticket's `lazy-pundit …` runs HEAD's code, not an installed release:
 *
 *   eval "$(npm run -s fixture:workspace -- [<week>])"     (default 8)
 *   lazy-pundit check
 *
 * `publish` waits at its prompt; pipe an answer (`echo p |`) or close stdin
 * (`</dev/null`) to drive it from a script.
 */
import { join } from "node:path";
import { draft } from "../src/index.ts";
import { FIXTURES, fearTheTurtle, WEEKS } from "../test/support/workspace.ts";

const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
const week = Number(process.argv[2] ?? 8);
let workspace: { dir: string; path: string; snapshot: string };
try {
  const snapshot = WEEKS[String(week)];
  if (!snapshot) throw new Error(`no committed snapshot for week ${week}`);
  const { dir, deps } = await fearTheTurtle(week);
  const { path } = await draft(dir, deps);
  workspace = { dir, path, snapshot };
} catch (e) {
  // The lines are eval'd, so a failure prints one that fails too: an empty
  // eval succeeds, and a `set -e` script would run on in the repo.
  const message = `fixture:workspace: ${e instanceof Error ? e.message : String(e)}`;
  console.log(`echo ${quoted(message)} >&2; false`);
  process.exit(1);
}
const { dir, path, snapshot } = workspace;
console.log(`cd ${quoted(dir)}`);
console.log(
  `export LAZY_PUNDIT_REPLAY=${quoted(join(FIXTURES, snapshot))} LAZY_PUNDIT_CLIPBOARD=off DRAFT=${quoted(path)}`,
);
console.log(
  `lazy-pundit() { node ${quoted(join(import.meta.dirname, "..", "src", "cli.ts"))} "$@"; }`,
);
