import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

const TEST_DIR = import.meta.dirname;

interface TestFile {
  path: string;
  text: string;
}

/**
 * The shortest body, in characters once comments and whitespace are gone,
 * that counts as setup worth sharing. A one-line helper such as
 * `() => expect(x).toBe(0)` (20) can match by chance; the copies this check
 * was built for were 156 (#164's `files`) and 355 (#169's `listedLeagues`),
 * and the shortest copy it found at its build, revise's `drafted`, was 95.
 */
const MIN_BODY_LENGTH = 80;

interface Helper {
  path: string;
  name: string;
  body: string;
}

/**
 * A top-level function's start, up to its parameter list's `(`: `function
 * name(`, or a `const` or `let` (typed or not) set to an arrow function or a
 * function expression. Group 1 is a declaration's name, group 2 a variable's,
 * and group 3 is set for a function expression.
 */
const DECLARATION =
  /^(?:export\s+)?(?:async\s+)?(?:function\*?\s+(\w+)\s*(?:<[^(]*>)?\(|(?:const|let)\s+(\w+)\s*(?::.*?)?=\s*(?:async\s+)?(function\*?\s*(?:\w+\s*)?)?(?:<[^(]*>)?\()/;

/** A line that closes a top-level declaration: `}`, `};`, `});` and the like. */
const CLOSER = /^[)}\]]+;?$/;

/** A line that starts the next top-level statement, ending the one before. */
const STATEMENT =
  /^(?:export|import|const|let|var|async|function|interface|type|class|enum|describe|test|it|beforeEach|afterEach|beforeAll|afterAll)\b|^\/[*/]/;

/**
 * Each top-level function in a formatted file, with its body: the text after
 * its parameter list (return type included), comments dropped and
 * whitespace collapsed, so neither name nor parameters count. A declaration
 * ends on its own line when that line ends in `;` or `}`, else at the first
 * column-0 closing line after it or before the next top-level statement, so a
 * template literal's lines at column 0 stay in the body. The parameter list
 * ends at its matching `)`, a parenthesis inside a string not counted.
 */
function helpers({ path, text }: TestFile): Helper[] {
  const lines = text.split("\n");
  const found: Helper[] = [];
  lines.forEach((line, i) => {
    const head = DECLARATION.exec(line);
    if (!head) return;
    let end = i + 1;
    if (!/[;}]$/.test(line)) {
      while (end < lines.length && !STATEMENT.test(lines[end] ?? "")) {
        if (CLOSER.test(lines[end++] ?? "")) break;
      }
    }
    const source = lines.slice(i, end).join("\n");
    let at = head[0].length;
    for (let depth = 1, quote = ""; at < source.length && depth > 0; at++) {
      const c = source[at];
      if (quote) {
        if (c === "\\") at++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    let body = source
      .slice(at)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/gm, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (head[3] !== undefined) body = body.replace(/;$/, "");
    else if (head[2] !== undefined) {
      if (!body.includes("=>")) return;
      body = body
        .replace(/\s*=>\s*/, " ")
        .replace(/;$/, "")
        .trim();
    }
    if (body.length < MIN_BODY_LENGTH) return;
    found.push({ path, name: head[1] ?? (head[2] as string), body });
  });
  return found;
}

/**
 * One line per top-level function whose body a function in an earlier test
 * file has too, naming both files and both functions.
 */
function copiedHelpers(files: TestFile[]): string[] {
  const first = new Map<string, Helper>();
  const copies: string[] = [];
  for (const helper of files.flatMap(helpers)) {
    const original = first.get(helper.body);
    if (!original) first.set(helper.body, helper);
    else if (original.path !== helper.path) {
      copies.push(
        `${helper.path} ${helper.name} has the body of ${original.path} ${original.name}: move it to test/support/ and import it in both`,
      );
    }
  }
  return copies;
}

/** `listedLeagues` as `test/all-leagues.test.ts` held it at b53db31. */
const LISTED_LEAGUES = [
  "async function listedLeagues(...slugs: string[]) {",
  "  const { dir, deps } = await fearTheTurtle(8);",
  "  const dirs: Record<string, string> = {};",
  "  for (const slug of slugs) {",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
  "    const own = await mkdtemp(join(tmpdir(), `lazy-pundit-${slug}-`));",
  '    await cp(join(dir, "workspace.md"), join(own, "workspace.md"));',
  "    dirs[slug] = own;",
  '    await listWorkspace(deps, { name: "rikhin", slug, dir: own });',
  "  }",
  "  return { deps, dirs };",
  "}",
];

/** `files` as `test/revise.test.ts` held it at 8cfb9c3's parent. */
const FILES = [
  "async function files(path: string) {",
  '  const prose = path.replace(/\\.md$/, ".llm.md");',
  "  return {",
  '    draft: await readFile(path, "utf8"),',
  '    prose: await readFile(prose, "utf8").catch(() => null),',
  "  };",
  "}",
];

/** `lines` with `from` on its first line changed to `to`. */
function renamed(lines: string[], from: string, to: string): string[] {
  const [first = "", ...rest] = lines;
  return [first.replace(from, to), ...rest];
}

/** Two test files: `a` holding `first`'s lines, `b` holding `second`'s. */
function twoFiles(first: string[], second: string[]): TestFile[] {
  return [
    { path: "test/a.test.ts", text: first.join("\n") },
    { path: "test/b.test.ts", text: second.join("\n") },
  ];
}

// `CODING_STANDARDS.md` (Tests) moves setup copied from another test file to
// `test/support/`, whose own files aren't compared (#178).
test("no test file holds a copy of another test file's helper", async () => {
  const names = (await readdir(TEST_DIR)).filter((n) => n.endsWith(".test.ts"));
  const files = await Promise.all(
    names.sort().map(async (n) => ({
      path: `test/${n}`,
      text: await readFile(join(TEST_DIR, n), "utf8"),
    })),
  );

  expect(copiedHelpers(files)).toEqual([]);
});

test("a renamed copy of #169's listedLeagues in another file is named, with both files", () => {
  const files = twoFiles(
    LISTED_LEAGUES,
    renamed(LISTED_LEAGUES, "listedLeagues(...slugs", "leagues(...names"),
  );

  expect(copiedHelpers(files)).toEqual([
    "test/b.test.ts leagues has the body of test/a.test.ts listedLeagues: move it to test/support/ and import it in both",
  ]);
});

test("#164's files() copied into another file as a commented arrow function is named", () => {
  const copy = [
    "const draftAndProse = async (p: string) => {",
    '  const prose = path.replace(/\\.md$/, ".llm.md"); // beside the draft',
    ...FILES.slice(2, -1),
    "};",
  ];

  expect(copiedHelpers(twoFiles(FILES, copy))).toEqual([
    "test/b.test.ts draftAndProse has the body of test/a.test.ts files: move it to test/support/ and import it in both",
  ]);
});

/** A helper writing a file whose template literal runs at column 0. */
function withTemplate(name: string, lastLine: string): string[] {
  return [
    `async function ${name}(dir: string) {`,
    "  await writeFile(",
    '    join(dir, "settings.yaml"),',
    "    `pundit: rikhin",
    "format: 1",
    `${lastLine}\`,`,
    "  );",
    "}",
  ];
}

test("bodies holding a multi-line string at column 0 compare whole", () => {
  expect(
    copiedHelpers(
      twoFiles(
        withTemplate("settings", "league_type: redraft"),
        withTemplate("options", "league_type: redraft"),
      ),
    ),
  ).toEqual([
    "test/b.test.ts options has the body of test/a.test.ts settings: move it to test/support/ and import it in both",
  ]);
  expect(
    copiedHelpers(
      twoFiles(
        withTemplate("settings", "league_type: redraft"),
        withTemplate("options", "league_type: keeper"),
      ),
    ),
  ).toEqual([]);
});

/** `files()`'s body under each first line, closed by `last`. */
function filesAs(first: string, last: string): string[] {
  return [first, ...FILES.slice(1, -1), last];
}

test.each([
  [
    "a typed const",
    filesAs(
      "const draftAndProse: (p: string) => Promise<Drafts> = async (p) => {",
      "};",
    ),
  ],
  ["a let", filesAs("let draftAndProse = async (p: string) => {", "};")],
  [
    "a function expression",
    filesAs("const draftAndProse = async function (p: string) {", "};"),
  ],
  [
    'a ")" in a default parameter',
    filesAs('async function draftAndProse(p = "\\")", q = "(") {', "}"),
  ],
])("files() copied as %s is named", (_form, copy) => {
  expect(copiedHelpers(twoFiles(FILES, copy))).toEqual([
    "test/b.test.ts draftAndProse has the body of test/a.test.ts files: move it to test/support/ and import it in both",
  ]);
});

test("two functions with one name and different bodies, in different files, pass", () => {
  const other = FILES.map((l) => l.replace('"utf8"),', '"latin1"),'));

  expect(copiedHelpers(twoFiles(FILES, other))).toEqual([]);
});

/** A file holding `name`, a function whose body is `length` characters long. */
function sized(path: string, name: string, length: number): TestFile {
  const quoted = "x".repeat(length - '{ return ""; }'.length);
  return { path, text: `function ${name}() {\n  return "${quoted}";\n}` };
}

test("a body one character under MIN_BODY_LENGTH passes, one at it is named", () => {
  const under = MIN_BODY_LENGTH - 1;

  expect(
    copiedHelpers([
      sized("test/a.test.ts", "short", under),
      sized("test/b.test.ts", "brief", under),
    ]),
  ).toEqual([]);
  expect(
    copiedHelpers([
      sized("test/a.test.ts", "long", MIN_BODY_LENGTH),
      sized("test/b.test.ts", "lengthy", MIN_BODY_LENGTH),
    ]),
  ).toEqual([
    "test/b.test.ts lengthy has the body of test/a.test.ts long: move it to test/support/ and import it in both",
  ]);
});

test("a copy within one file is left to review", () => {
  const files = [
    {
      path: "test/a.test.ts",
      text: [...FILES, "", ...renamed(FILES, "files", "again")].join("\n"),
    },
  ];

  expect(copiedHelpers(files)).toEqual([]);
});
