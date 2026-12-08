/**
 * Finds stacked doc comments: one closed and another opened on the next
 * line. An insertion anchored on a function's first line lands between that
 * function and its doc comment, leaving the function bare and two comments
 * on the new one (#177).
 *
 *   node scripts/stacked-doc-comments.ts <file>
 *
 * Prints a line for each stacked pair and exits 1, or exits 0 when there's
 * none (2 with no file named). Callers: `test/doc-comments.test.ts` (every
 * `.ts` file under `src/`, `test/` and `scripts/`) and
 * `.claude/hooks/stacked-doc-comments.sh` (the file an Edit or Write just
 * changed), so the two read the one pattern.
 */
import { readFileSync } from "node:fs";

/** A doc comment's close, then another's open on the next line. */
const STACKED = /\*\/[ \t]*\r?\n[ \t]*\/\*\*/g;

/** The line (from 1) of each `/**` that opens straight after another doc comment closes. */
export function stackedDocComments(text: string): number[] {
  return [...text.matchAll(STACKED)].map(
    (m) => text.slice(0, m.index + m[0].length).split("\n").length,
  );
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) {
    console.error("usage: node scripts/stacked-doc-comments.ts <file>");
    process.exit(2);
  }
  const lines = stackedDocComments(readFileSync(path, "utf8"));
  for (const line of lines) {
    console.log(
      `${path}:${line}: a doc comment opens straight after another closes, so the earlier one now sits on the wrong declaration. Move it back onto its own declaration (test/doc-comments.test.ts).`,
    );
  }
  process.exit(lines.length > 0 ? 1 : 0);
}
