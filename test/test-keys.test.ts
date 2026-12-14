import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

const TEST_DIR = import.meta.dirname;

interface TestFile {
  path: string;
  text: string;
}

/** An assignment to a workspace's Anthropic key, which only a `test/support/` helper makes. */
const KEY_ASSIGNMENT = /env\.anthropicApiKey\s*=(?!=)/;

/** One line per line of a test file that gives a workspace its Anthropic key by hand. */
function keyAssignments(files: TestFile[]): string[] {
  return files.flatMap(({ path, text }) =>
    text
      .split("\n")
      .flatMap((line, i) =>
        KEY_ASSIGNMENT.test(line)
          ? [
              `${path}:${i + 1} sets the Anthropic key by hand: use withKey, withLlm, giveKey or keyedCopy from test/support/revision.ts`,
            ]
          : [],
      ),
  );
}

test("no test file sets a workspace's Anthropic key by hand", async () => {
  const names = (await readdir(TEST_DIR)).filter((n) => n.endsWith(".test.ts"));
  const files = await Promise.all(
    names.sort().map(async (n) => ({
      path: `test/${n}`,
      text: await readFile(join(TEST_DIR, n), "utf8"),
    })),
  );

  expect(keyAssignments(files)).toEqual([]);
});

test("a key set by hand is named with its file and line", () => {
  const text = [
    "const ws = await fearTheTurtle(8);",
    // Split, so that this file doesn't break its own rule.
    `ws.deps.env.anthropicApiKey ${"="} KEY;`,
  ].join("\n");

  expect(keyAssignments([{ path: "test/a.test.ts", text }])).toEqual([
    "test/a.test.ts:2 sets the Anthropic key by hand: use withKey, withLlm, giveKey or keyedCopy from test/support/revision.ts",
  ]);
});

test("a comparison with the key is not an assignment", () => {
  const text = "expect(deps.env.anthropicApiKey === KEY).toBe(true);";

  expect(keyAssignments([{ path: "test/a.test.ts", text }])).toEqual([]);
});
