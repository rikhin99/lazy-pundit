import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const SRC = join(ROOT, "src");

/**
 * GLOSSARY.md _Avoid_ terms with no second meaning in our code, which the
 * test enforces. Every _Avoid_ term sits here or in REVIEWED; the second test
 * fails on one in neither, so a new glossary entry gets sorted the day it's
 * written.
 */
const ENFORCED = [
  "draft page",
  "live view",
  "problems panel",
  "game",
  "owner",
  "username",
  "alias",
  "writer",
  "ranker",
  "franchise",
  "voice",
  "tone",
  "standard persona",
  "example blurb",
  "sample persona",
  "playoff odds",
  "magic number",
  "in the hunt",
  "monthly cap",
  "hard cap",
  "rate card",
  "billing",
  "side bet",
  "bench points",
  "ledger",
  "final week",
  "regenerate",
  "banned topic",
  "blocklist",
  "prompt data",
  "llm input",
  "llm log",
  "prompt log",
  "suggested ranking",
  "default ranking",
  "starting order snapshot",
  "coaching efficiency",
  "max points",
  "fact checker",
  "force publish",
  "previous ranking",
  "last week's ranking",
  "template",
  "fallback snapshot",
  "usage summary",
  "used lore",
  "lore history",
  "bot",
  "weekly lore",
  "temporary lore",
  "submission",
  "upload",
];

/**
 * _Avoid_ terms that also carry a meaning we use, so the reviewer judges each
 * use: "player" (an NFL player), "ranking" (its own entry), "export" (the
 * keyword), a platform's "league id", the HTTP "header", "revision" (its own
 * entry, avoided only for an edition), a file's FORMAT "version", an LLM
 * call's "token" and ESPN's other cookie, "swid", which code and comments name,
 * a "free agent", and the "LLM provider" (avoided only for an assistant).
 */
const REVIEWED = [
  "token",
  "swid",
  "league id",
  "league name",
  "user",
  "account",
  "player",
  "user id",
  "roster",
  "cache",
  "fixture",
  "pull",
  "usage",
  "cost",
  "budget",
  "limit",
  "pricing",
  "rules",
  "settings",
  "punishment",
  "balance",
  "power score",
  "standings",
  "header",
  "summary",
  "rewrite",
  "bracket",
  "division",
  "rating",
  "ranking",
  "recommendation",
  "export",
  "save",
  "rank",
  "errors",
  "issues",
  "warnings",
  "warning",
  "override",
  "test suite",
  "usage stats",
  "post",
  "theme",
  "revision",
  "version",
  "agent",
  "llm provider",
];

/**
 * Each GLOSSARY.md _Avoid_ term with the entry it belongs to, lowercased and
 * without its narrowing parenthesis: "Game (for the fantasy contest)" is
 * "game". A sentence after the list explains it and is left out.
 */
async function glossaryAvoidTerms(): Promise<Map<string, string>> {
  const glossary = await readFile(join(ROOT, "GLOSSARY.md"), "utf8");
  const terms = new Map<string, string>();
  let entry = "";
  for (const line of glossary.split("\n")) {
    const heading = line.match(/^\*\*(.+?)\*\*:/);
    if (heading?.[1]) entry = heading[1].toLowerCase();
    const avoid = line.match(/^_Avoid_:\s*(.*)$/);
    if (!avoid?.[1]) continue;
    const list = avoid[1].replace(/\([^)]*\)/g, "").split(/\.\s/)[0] ?? "";
    for (const raw of list.split(",")) {
      const term = raw.trim().toLowerCase().replace(/-/g, " ");
      if (term && term.split(" ").length <= 4) terms.set(term, entry);
    }
  }
  return terms;
}

/** `term` or its plural, as whole words. */
function wordPattern(term: string): RegExp {
  return new RegExp(`\\b${term}(s|es)?\\b`);
}

/** Files whose string literals are domain prose too: what the LLM is told. */
const PROSE_FILES = ["prompt.ts"];

/** Platform adapters may name a platform's own fields, such as `owner_id`. */
const PLATFORM_DIRS = ["sleeper", "espn"];

/**
 * A library's own member names, skipped whole before an identifier is split
 * into words. The same words in a name of ours are still checked.
 */
const LIBRARY_NAMES = [
  // zod's z.templateLiteral: a schema for a string's pattern, not a publish style.
  "templateLiteral",
];

/** Files whose help text (`.description(`, `.option(`, `.argument(`) pundits read in `--help`. */
const HELP_FILES = ["cli.ts"];

/** A string literal: double, single or backtick quoted. */
const STRING = /`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/;

/**
 * The text of each string argument to a `.description(`, `.option(` or
 * `.argument(` call, lowercased, and of a same-file `const NAME = "…"` passed
 * to one by name, as `ALL_HELP` is.
 */
function helpTexts(text: string): string[] {
  const consts = new Map(
    [
      ...text.matchAll(
        new RegExp(`\\bconst (\\w+) =\\s*(${STRING.source});`, "g"),
      ),
    ].map((m) => [m[1] as string, (m[2] as string).slice(1, -1)]),
  );
  // A comment inside a call is skipped whole, so an apostrophe in it can't
  // stop the scan.
  const token = new RegExp(
    `\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/|${STRING.source}|[()]|[\\w$]+|[^()"'\`\\w$/]+|\\/`,
    "y",
  );
  const texts: string[] = [];
  for (const call of text.matchAll(/\.(?:description|option|argument)\(/g)) {
    token.lastIndex = (call.index ?? 0) + call[0].length;
    for (
      let depth = 1, m = token.exec(text);
      m && depth > 0;
      m = token.exec(text)
    ) {
      const t = m[0];
      if (t === "(") depth++;
      else if (t === ")") depth--;
      else if (/^["'`]/.test(t)) texts.push(t.slice(1, -1));
      else if (consts.has(t)) texts.push(consts.get(t) as string);
    }
  }
  return texts.map((t) => t.toLowerCase().replace(/-/g, " "));
}

/** Splits `closeGameCount` or `CLOSE_GAME` into "close game count". */
function words(identifier: string): string {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_$]+/g, " ")
    .toLowerCase();
}

/** A dashed slug such as "losers-bracket": a setting's key or value. */
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)+$/;

/**
 * A file's identifiers, comments and slug strings, as lowercase words. Other
 * string and regex literals are left out: they hold platform text and the
 * pundit prose the validator recognizes, such as "3-game heater". A slug is
 * kept, since it's a value a pundit types into a workspace file.
 */
function namesAndComments(text: string): string[] {
  const comments: string[] = [];
  const slugs: string[] = [];
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, (c) => {
      comments.push(c);
      return " ";
    })
    .replace(/(^|[^:"'`\w])(\/\/.*)$/gm, (_, before, c) => {
      comments.push(c);
      return before;
    })
    .replace(new RegExp(STRING.source, "g"), (s) => {
      if (SLUG.test(s.slice(1, -1))) slugs.push(s.slice(1, -1));
      return " ";
    })
    .replace(
      /([=(,:!&|?{};[]\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\n\\[])+\/[a-z]*/g,
      "$1 ",
    );
  const identifiers = code.match(/[A-Za-z_$][\w$]*/g) ?? [];
  return [
    ...identifiers.filter((i) => !LIBRARY_NAMES.includes(i)).map(words),
    ...[...comments, ...slugs].map((c) => c.toLowerCase().replace(/-/g, " ")),
  ];
}

/**
 * The ENFORCED terms a `src/` file at `path` (relative to `src/`) uses, each as
 * "src/<path>: "<term>", say <entry>".
 */
function srcOffences(
  path: string,
  text: string,
  glossary: Map<string, string>,
): string[] {
  const found = namesAndComments(text);
  if (PROSE_FILES.includes(path)) {
    found.push(text.toLowerCase().replace(/-/g, " "));
  }
  if (HELP_FILES.includes(path)) found.push(...helpTexts(text));
  const offences: string[] = [];
  for (const t of ENFORCED) {
    const avoid = wordPattern(t);
    const hit = found.find((w) => avoid.test(w));
    if (hit) {
      offences.push(
        `src/${path}: "${hit.match(avoid)?.[0]}", say ${glossary.get(t) ?? "?"}`,
      );
    }
  }
  return offences;
}

test("code and comments use glossary terms, not their Avoid terms", async () => {
  const glossary = await glossaryAvoidTerms();
  const entries = await readdir(SRC, { withFileTypes: true, recursive: true });
  const offences: string[] = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith(".ts")) continue;
    const path = relative(SRC, join(e.parentPath, e.name));
    if (PLATFORM_DIRS.some((dir) => path.startsWith(`${dir}/`))) continue;
    const text = await readFile(join(e.parentPath, e.name), "utf8");
    offences.push(...srcOffences(path, text, glossary));
  }
  expect(offences).toEqual([]);
});

describe("the code check on planted lines", () => {
  test("a library member on the allowlist passes", async () => {
    const text = 'const s = z.object({ zz: z.templateLiteral(["a"]) });';
    expect(srcOffences("planted.ts", text, await glossaryAvoidTerms())).toEqual(
      [],
    );
  });

  test("our own name holding an Avoid term still fails", async () => {
    const text = 'const templateName = "a";';
    expect(srcOffences("planted.ts", text, await glossaryAvoidTerms())).toEqual(
      ['src/planted.ts: "template", say publish style'],
    );
  });

  test.each([
    [
      'program.description("Print the draft, for the writer.");',
      "writer",
      "pundit",
    ],
    [
      'program.option("--zz", "regenerate the intro");',
      "regenerate",
      "revision",
    ],
    ['program.argument("<team>", "the writer\'s team");', "writer", "pundit"],
    [
      'const HELP = "for the writer";\nprogram.option("--all", HELP);',
      "writer",
      "pundit",
    ],
    [
      'program.option(\n  "--zz", // it\'s a flag\n  "regenerate the intro",\n);',
      "regenerate",
      "revision",
    ],
  ])("help text in cli.ts fails: %s", async (text, term, entry) => {
    expect(srcOffences("cli.ts", text, await glossaryAvoidTerms())).toEqual([
      `src/cli.ts: "${term}", say ${entry}`,
    ]);
  });
});

/** A `test(…)` or `describe(…)` call's title: the behaviour in domain words. */
const TITLE =
  /\b(?:test|describe)(?:\.\w+)*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;

/** A platform's own words a title quotes, as the wizard asks for them. */
const PLATFORM_PHRASES = [/sleeper username/g];

test("test titles use glossary terms, not their Avoid terms", async () => {
  const glossary = await glossaryAvoidTerms();
  // A glossary term may hold another's _Avoid_ word: "tone control".
  const headings = [
    ...(await readFile(join(ROOT, "GLOSSARY.md"), "utf8")).matchAll(
      /^\*\*(.+?)\*\*:/gm,
    ),
  ].map((m) => new RegExp(`\\b${(m[1] as string).toLowerCase()}s?\\b`, "g"));
  const entries = await readdir(join(ROOT, "test"), { withFileTypes: true });
  const offences: string[] = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith(".test.ts")) continue;
    if (e.name.startsWith("scratch-")) continue;
    const text = await readFile(join(e.parentPath, e.name), "utf8");
    for (const [, , title] of text.matchAll(TITLE)) {
      const words = [...headings, ...PLATFORM_PHRASES]
        .reduce(
          (w, phrase) => w.replace(phrase, " "),
          (title as string).toLowerCase(),
        )
        .replace(/-/g, " ");
      for (const t of ENFORCED) {
        const hit = words.match(wordPattern(t))?.[0];
        if (hit) {
          offences.push(`test/${e.name}: "${hit}", say ${glossary.get(t)}`);
        }
      }
    }
  }
  expect(offences).toEqual([]);
});

/** What pundits read about the tool, outside `src/`. */
const PUNDIT_DOCS = ["README.md", "CHANGELOG.md"];

/** Glossary names that hold an _Avoid_ word: the "points per game" method. */
const GLOSSARY_PHRASES = [/points per game/g];

test("the README and CHANGELOG use glossary terms, not their Avoid terms", async () => {
  const glossary = await glossaryAvoidTerms();
  const offences: string[] = [];
  for (const doc of PUNDIT_DOCS) {
    const prose = GLOSSARY_PHRASES.reduce(
      (text, phrase) => text.replace(phrase, " "),
      (await readFile(join(ROOT, doc), "utf8"))
        .replace(/^```[\s\S]*?^```/gm, " ")
        .replace(/`[^`\n]*`/g, " ")
        .toLowerCase()
        .replace(/-/g, " "),
    );
    for (const t of ENFORCED) {
      const hit = prose.match(wordPattern(t));
      if (hit) offences.push(`${doc}: "${hit[0]}", say ${glossary.get(t)}`);
    }
  }
  expect(offences).toEqual([]);
});

/**
 * Words for what the code handles that no pundit sees, each with what pundit
 * prose says instead. Comments and code spans may use them.
 */
const CODE_ONLY: Record<string, string> = {
  blob: "stored payload",
  enoent: "what's missing, in words",
};

test("the README, CHANGELOG and glossary keep code-only words in code spans", async () => {
  const offences: string[] = [];
  for (const doc of [...PUNDIT_DOCS, "GLOSSARY.md"]) {
    const prose = (await readFile(join(ROOT, doc), "utf8"))
      .replace(/^```[\s\S]*?^```/gm, " ")
      .replace(/`[^`\n]*`/g, " ")
      .toLowerCase();
    for (const [word, instead] of Object.entries(CODE_ONLY)) {
      const hit = prose.match(wordPattern(word));
      if (hit) offences.push(`${doc}: "${hit[0]}", say ${instead}`);
    }
  }
  expect(offences).toEqual([]);
});

test("every glossary Avoid term is enforced or left to the reviewer", async () => {
  const glossary = [...(await glossaryAvoidTerms()).keys()];
  const sorted = [...ENFORCED, ...REVIEWED];
  expect({
    unsorted: glossary.filter((t) => !sorted.includes(t)),
    notInGlossary: sorted.filter((t) => !glossary.includes(t)),
  }).toEqual({ unsorted: [], notInGlossary: [] });
});
