import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const MAP = join(ROOT, "docs", "agents", "module-map.md");

/** Every source module, as a path under `src/`. */
async function modules(): Promise<string[]> {
  const entries = await readdir(join(ROOT, "src"), { recursive: true });
  return entries
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => f.split("\\").join("/"))
    .sort();
}

/** The `src/` paths the map's module table names, in backticks. */
async function mapped(): Promise<string[]> {
  const text = await readFile(MAP, "utf8");
  const table = text.slice(
    text.indexOf("## Modules"),
    text.indexOf("## Tests"),
  );
  return [...table.matchAll(/`([\w/-]+\.ts)`/g)]
    .map((m) => m[1] as string)
    .sort();
}

/** The values `test/support/` exports, as `file: name` (types and default exports left out). */
async function supportHelpers(): Promise<string[]> {
  const dir = join(ROOT, "test", "support");
  const helpers: string[] = [];
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".ts"))) {
    const text = await readFile(join(dir, file), "utf8");
    for (const m of text.matchAll(
      /^export (?:async )?(?:function|const|class) (\w+)/gm,
    )) {
      helpers.push(`${file}: ${m[1]}`);
    }
  }
  return helpers.sort();
}

test("the module map's Tests section names every helper test/support/ exports", async () => {
  const text = await readFile(MAP, "utf8");
  const tests = text.slice(text.indexOf("## Tests"));
  const named = (name: string) => new RegExp(`\`${name}(?![\\w])`).test(tests);

  // A new helper in test/support/ needs a mention under "## Tests" in docs/agents/module-map.md.
  expect(
    (await supportHelpers()).filter((h) => !named(h.split(": ")[1] ?? "")),
  ).toEqual([]);
});

test("the module map's Tests section names every test file", async () => {
  const text = await readFile(MAP, "utf8");
  const tests = text.slice(text.indexOf("## Tests"));
  const files = (await readdir(join(ROOT, "test")))
    .filter((f) => f.endsWith(".test.ts") && !f.startsWith("scratch-"))
    .map((f) => f.slice(0, -".test.ts".length));

  // A new test file needs its name in backticks under "## Tests" in docs/agents/module-map.md, in its seam's list.
  expect(
    files.filter(
      (f) => !tests.includes(`\`${f}\``) && !tests.includes(`\`${f}.test.ts\``),
    ),
  ).toEqual([]);
});

/** The names `src/index.ts` exports, values and types. */
async function indexExports(): Promise<Set<string>> {
  const text = await readFile(join(ROOT, "src", "index.ts"), "utf8");
  const names = new Set<string>();
  for (const m of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of (m[1] as string).split(",")) {
      const name = part
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)
        .pop();
      if (name) names.add(name);
    }
  }
  for (const m of text.matchAll(
    /export\s+(?:async\s+)?(?:function|const|class|type|interface)\s+(\w+)/g,
  )) {
    names.add(m[1] as string);
  }
  return names;
}

// In #92 the standards review's one hard finding was a test importing
// `WorkspaceFileError` from front-matter.ts, which index.ts exports.
test("tests import from a src/ module only what index.ts doesn't export (Direct imports)", async () => {
  const exported = await indexExports();
  const dir = join(ROOT, "test");
  const direct: string[] = [];
  for (const file of await readdir(dir, { recursive: true })) {
    if (!file.endsWith(".ts")) continue;
    const text = await readFile(join(dir, file), "utf8");
    for (const m of text.matchAll(
      /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"((?:\.\.\/)+src\/[^"]+)"/g,
    )) {
      if ((m[2] as string).endsWith("/index.ts")) continue;
      for (const part of (m[1] as string).split(",")) {
        const name = part
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)[0];
        if (name && exported.has(name)) direct.push(`${file}: ${name}`);
      }
    }
  }

  // Import these from ../src/index.ts instead.
  expect(direct).toEqual([]);
});

/** The names a source file exports: declarations and `export { … }` lists, types included. */
function exportedNames(src: string): Set<string> {
  const names = new Set<string>();
  for (const m of src.matchAll(
    /^export (?:async )?(?:function|const|let|class|interface|type|enum) (\w+)/gm,
  )) {
    names.add(m[1] as string);
  }
  for (const m of src.matchAll(/^export (?:type )?\{([^}]*)\}/gm)) {
    for (const item of (m[1] as string).split(",")) {
      const name = item
        .replace(/^\s*type /, "")
        .split(" as ")
        .pop()
        ?.trim();
      if (name) names.add(name);
    }
  }
  return names;
}

test("each name in a module row's exports column is exported by that row's files", async () => {
  const text = await readFile(MAP, "utf8");
  const table = text.slice(
    text.indexOf("## Modules"),
    text.indexOf("## Tests"),
  );
  const stale: string[] = [];
  for (const row of table.split("\n").filter((l) => l.startsWith("| `"))) {
    const cells = row.split(" | ");
    const files = [...(cells[0] as string).matchAll(/`([\w/-]+\.ts)`/g)].map(
      (m) => m[1] as string,
    );
    const exported = new Set<string>();
    for (const file of files) {
      const src = await readFile(join(ROOT, "src", file), "utf8");
      for (const name of exportedNames(src)) exported.add(name);
    }
    // Notes in parentheses, and a file named in passing, aren't exports.
    let cell = cells.at(-1) as string;
    while (/\([^()]*\)/.test(cell)) cell = cell.replace(/\([^()]*\)/g, "");
    for (const [, name] of cell.matchAll(/`([^`]+)`/g)) {
      if (!name?.endsWith(".ts") && !exported.has(name as string)) {
        stale.push(`${files.join(", ")}: ${name}`);
      }
    }
  }

  // A name moved or removed in src/ needs its row in docs/agents/module-map.md changed too.
  expect(stale).toEqual([]);
});

test("the module map names every source module, and only those", async () => {
  const [actual, named] = await Promise.all([modules(), mapped()]);

  // A new module needs a row in docs/agents/module-map.md; a removed one, its row gone.
  expect(actual.filter((f) => !named.includes(f))).toEqual([]);
  expect(named.filter((f) => !actual.includes(f))).toEqual([]);
});
