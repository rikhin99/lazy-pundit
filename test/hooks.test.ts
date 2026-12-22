import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { describe, expect, test } from "vitest";
import { gitFreeEnv } from "./support/git-env.ts";
import { runnerForms } from "./support/runner-forms.ts";

const ROOT = join(import.meta.dirname, "..");

// A made-up denylist, so the denylist checks run where the real one is absent (CI).
const TMP = mkdtempSync(join(tmpdir(), "lazy-pundit-denylist-"));
const DENYLIST = join(TMP, "denylist.txt");
writeFileSync(DENYLIST, "# made up\nZorblax\nQuix\nThe Mob Squad\nrikhin99\n");
const BODY = join(TMP, "body.md");
writeFileSync(BODY, "Week 8: The Mob Squad cashed in.\n");

/**
 * One input each hook in `.claude/settings.json` must refuse. A hook the
 * harness can't run (not executable, say) fails without blocking anything, so
 * each is run here as the harness runs it: as a program, not through `sh`.
 */
const REFUSED: Record<string, object> = {
  "edit-with-edit.sh": {
    tool_name: "Bash",
    tool_input: { command: "sed -i '' 's/a/b/' src/cli.ts" },
  },
  "ticket-brief.sh": {
    tool_name: "Bash",
    tool_input: { command: "gh issue view 71 --comments" },
  },
  "mutate-one.sh": {
    tool_name: "Bash",
    tool_input: {
      command:
        "npm run -s mutate -- f 'a' 'b' t; echo ===; npm run -s mutate -- f 'c' 'd' t",
    },
  },
  "commit-message-file.sh": {
    tool_name: "Bash",
    tool_input: {
      command:
        "cat > /tmp/msg.txt <<'EOF'\nA message\nEOF\ngit commit -F /tmp/msg.txt",
    },
  },
  "read-by-outline.sh": {
    tool_name: "Read",
    tool_input: { file_path: join(ROOT, "GLOSSARY.md") },
  },
  "docs-by-section.sh": {
    tool_name: "Bash",
    tool_input: { command: "command cat docs/agents/ticket-workflow.md" },
  },
  "denylist-gh.sh": {
    tool_name: "Bash",
    tool_input: { command: "gh issue comment 96 --body 'Zorblax won'" },
  },
  "long-line-docs.sh": {
    tool_name: "Bash",
    tool_input: { command: "grep -n -i handle docs/agents/module-map.md" },
  },
  "git-log-subjects.sh": {
    tool_name: "Bash",
    tool_input: { command: "git log --oneline -3" },
  },
  "echo-equals.sh": {
    tool_name: "Bash",
    tool_input: { command: "git status; echo =====; git log -1" },
  },
  "biome-format.sh": {
    tool_name: "Bash",
    tool_input: { command: "npx prettier --write src/cli.ts" },
  },
  "plain-prose-reminder.sh": {
    tool_name: "Edit",
    session_id: `refused-${basename(TMP)}`,
    tool_input: { file_path: join(ROOT, "src", "validator", "extract.ts") },
  },
  "stacked-doc-comments.sh": {
    tool_name: "Edit",
    tool_input: { file_path: join(TMP, "src", "stacked.ts") },
  },
};
mkdirSync(join(TMP, "src"));
writeFileSync(
  join(TMP, "src", "stacked.ts"),
  "/** One. */\n/** Two. */\nexport const two = 2;\n",
);

/**
 * The CLAUDE_PROJECT_DIR each hook's REFUSED input needs, when it isn't the
 * repo root: no repo file may hold a stacked doc comment.
 */
const REFUSED_PROJECT: Record<string, string> = {
  "stacked-doc-comments.sh": TMP,
};

/** The brief-aware ticket query of `ticket-workflow.md`'s step 1. */
const BRIEF_QUERY =
  '(.comments | map(.body)) as $c | ($c | map(test("## Agent Brief")) | rindex(true)) as $i | .title, (if $i then (.body | split("## Input from")[0]) else .body end), $c[($i // -1):][]';

/**
 * Runs a hook as the harness does, on a Bash command, from the repo root.
 * `cwd` is the Bash call's folder, sent in the input; `home` is its `HOME`;
 * `agentId` marks a subagent's call, as the harness does; `projectDir` is
 * `CLAUDE_PROJECT_DIR`, the repo root unless given.
 */
function runHook(
  hook: string,
  command: string,
  denylist = DENYLIST,
  {
    cwd,
    home,
    agentId,
    projectDir = ROOT,
  }: {
    cwd?: string;
    home?: string;
    agentId?: string;
    projectDir?: string;
  } = {},
) {
  return spawnSync(join(ROOT, ".claude", "hooks", hook), {
    input: JSON.stringify({
      tool_name: "Bash",
      cwd,
      agent_id: agentId,
      tool_input: { command },
    }),
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: projectDir,
      DENYLIST: denylist,
      ...(home ? { HOME: home } : {}),
    },
    encoding: "utf8",
  });
}

/**
 * `runnerForms(command, file)` as a hook table's rows, each refused (exit 2)
 * but the forms in `letThrough`, which the hook lets through at HEAD (exit 0).
 */
function runnerRows(
  command: string,
  file: string,
  letThrough: string[] = [],
): [string, number][] {
  const forms = runnerForms(command, file);
  const unknown = letThrough.filter((form) => !forms.includes(form));
  if (unknown.length > 0) {
    throw new Error(`Not a runner form: ${unknown.join(", ")}`);
  }
  return forms.map((form) => [form, letThrough.includes(form) ? 0 : 2]);
}

/**
 * Runs a hook on a Read of `path` (from the repo root, unless absolute), as
 * the harness does.
 */
function runRead(
  hook: string,
  path: string,
  range: { offset?: number; limit?: number } = {},
  agentId?: string,
) {
  return spawnSync(join(ROOT, ".claude", "hooks", hook), {
    input: JSON.stringify({
      tool_name: "Read",
      agent_id: agentId,
      // As given, not normalized: a `..` in the path stays in it.
      tool_input: {
        file_path: isAbsolute(path) ? path : `${ROOT}/${path}`,
        ...range,
      },
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
    encoding: "utf8",
  });
}

// A Bash call's folder and HOME for the body-file cases, each holding a
// c.md with a denied name and a clean.md without one (#147).
const CALL_DIR = mkdtempSync(join(tmpdir(), "lazy-pundit-call-"));
const CALL_HOME = mkdtempSync(join(tmpdir(), "lazy-pundit-home-"));
for (const dir of [CALL_DIR, CALL_HOME]) {
  writeFileSync(join(dir, "c.md"), "Zorblax won\n");
  writeFileSync(join(dir, "clean.md"), "Week 8 went to form.\n");
}
mkdirSync(join(CALL_DIR, "sub"));
writeFileSync(join(CALL_DIR, "sub", "clean.md"), "Week 8 went to form.\n");
writeFileSync(join(CALL_DIR, "a=c.md"), "Zorblax won\n");

// A project whose workflow has its `## ` headings at lines 5, 10 and 15, so
// the range rows don't move when a retro grows a step of the real one (#191).
const WORKFLOW_PROJECT = mkdtempSync(join(tmpdir(), "lazy-pundit-workflow-"));
const WORKFLOW = join(WORKFLOW_PROJECT, "docs", "agents", "ticket-workflow.md");
mkdirSync(join(WORKFLOW_PROJECT, "docs", "agents"), { recursive: true });
writeFileSync(
  WORKFLOW,
  `${[
    "# Ticket workflow",
    "",
    "Read each step as you reach it.",
    "",
    "## 1. One",
    ...Array(4).fill("Step one."),
    "## 2. Two",
    ...Array(4).fill("Step two."),
    "## 3. Three",
    ...Array(3).fill("Step three."),
  ].join("\n")}\n`,
);

/** Each hook command's script, as a path under `.claude/hooks/`. */
function hooks(): string[] {
  const settings = JSON.parse(
    readFileSync(join(ROOT, ".claude", "settings.json"), "utf8"),
  ) as {
    hooks: Record<string, { hooks: { command: string }[] }[]>;
  };
  const commands = Object.values(settings.hooks).flatMap((matchers) =>
    matchers.flatMap((m) => m.hooks.map((h) => h.command)),
  );
  return [
    ...new Set(
      commands.map((c) =>
        c.replace('"$CLAUDE_PROJECT_DIR"/.claude/hooks/', ""),
      ),
    ),
  ];
}

describe("the repo's hooks", () => {
  test("each one has an input it refuses", () => {
    expect(hooks().sort()).toEqual(Object.keys(REFUSED).sort());
  });

  test.each(hooks())("%s runs as a program and refuses its input", (hook) => {
    const run = spawnSync(join(ROOT, ".claude", "hooks", hook), {
      input: JSON.stringify(REFUSED[hook]),
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: REFUSED_PROJECT[hook] ?? ROOT,
        DENYLIST,
      },
      encoding: "utf8",
    });

    expect(run.error).toBeUndefined();
    expect(run.status).toBe(2);
    expect(run.stderr).not.toBe("");
  });

  test("runnerForms gives each form that runs a command on a file", () => {
    expect(runnerForms("sed -n 7,12p", "docs/a.md")).toEqual([
      "npx sed -n 7,12p docs/a.md",
      "FOO=1 sed -n 7,12p docs/a.md",
      "env sed -n 7,12p docs/a.md",
      "echo docs/a.md | xargs sed -n 7,12p",
      "find docs -name a.md -exec sed -n 7,12p {} \\;",
      "timeout 5 sed -n 7,12p docs/a.md",
      "nice -n 5 sed -n 7,12p docs/a.md",
      "echo $(sed -n 7,12p docs/a.md)",
      "echo `sed -n 7,12p docs/a.md`",
      "\\sed -n 7,12p docs/a.md",
      "/usr/bin/sed -n 7,12p docs/a.md",
      "echo docs/a.md | parallel sed -n 7,12p {}",
      'for f in docs/a.md; do sed -n 7,12p "$f"; done',
      "cd docs && sed -n 7,12p a.md",
    ]);
  });

  // In #76, `grep -n -E 'logKey|^' src/stakes.ts` printed every line (4.8k).
  test.each([
    ["grep -n -E 'logKey|^' src/stakes.ts", 2],
    ["grep -n -E 'logKey||lastPublished' src/stakes.ts", 2],
    ["grep -n -E '.*|logKey' src/stakes.ts", 2],
    ["grep -n -E 'logKey|lastPublished' src/stakes.ts || true", 0],
    ["grep -n -E '^export|^function' src/stakes.ts", 0],
    // In #106, a module-map row's literal pipe read as an alternative.
    ["grep -n '^| `lineup.ts`' docs/agents/module-map.md", 0],
    ["grep -n -F -e '| `lineup.ts`' docs/agents/module-map.md", 0],
    ["grep -nF '||' src/stakes.ts", 0],
    ["grep -n 'logKey\\|^' src/stakes.ts", 2],
    ["grep -n -iE 'logKey|^' src/stakes.ts", 2],
  ])("read-by-outline.sh on %s exits %i", (command, status) => {
    expect(runHook("read-by-outline.sh", command).status).toBe(status);
  });

  // In #63(a)'s retro, saving two ticket bodies to edit was refused, and three
  // one-line edits cost a 42k subagent; a body saved to a file isn't read here.
  test.each([
    [
      "gh issue view 66 --json body > /tmp/66.md && gh issue view 64 > /tmp/64.md",
      0,
    ],
    [
      "gh issue view 66 --json body --jq .body > a.md; gh issue view 64 >b.md",
      0,
    ],
    [
      "gh issue view 66 > a.md && gh issue view 64 --json body && gh issue view 63",
      2,
    ],
    ["gh issue view 66 --json body && gh issue view 64 --json body", 2],
    ["gh issue view 66 2>&1 > /tmp/66.md && gh issue view 64 2>&1", 2],
    // In #123 a ticket's whole thread came in as JSON (7.2k with the workflow).
    ["gh issue view 123 --json title,body,labels,comments", 2],
    // In #171 a hand-written query printed the body's Input sections, which
    // the Agent Brief supersedes; `npm run -s ticket` prints it as step 1 asks.
    [
      "gh issue view 123 --json title,body,comments --jq '.title, .body, (.comments[-1].body // \"\")'",
      2,
    ],
    ["gh issue view 123 --json body,labels", 2],
    ["gh issue view 171 --json title,body,labels --jq .body", 2],
    ["gh issue view 171", 2],
    ["gh issue view 171 --comments > /dev/stdout", 2],
    ["gh issue view 171 --json body -q .body", 2],
    ["gh issue view 171 --json=body --jq .body", 2],
    ["gh issue view --json body 171", 2],
    ["gh -R rikhin99/lazy-pundit issue view 171 --json body", 2],
    ["gh issue view 171 --repo rikhin99/lazy-pundit --json comments", 2],
    ["gh issue view 171 --json body | jq -r .body", 2],
    ["gh issue view 171 --json body --jq .body | tee b.md", 2],
    ["gh issue view 171 --json body 2>&1 | head -40", 2],
    ['echo "$(gh issue view 171 --json body --jq .body)"', 2],
    ["git status; gh issue view 171 --json body --jq .body", 2],
    ["gh issue view https://github.com/o/r/issues/171 --json body", 2],
    ["gh api repos/rikhin99/lazy-pundit/issues/171", 2],
    ["gh api repos/rikhin99/lazy-pundit/issues/171/comments", 2],
    ["gh api repos/o/r/issues/171 --jq .body", 2],
    ["gh issue view 171 --json labels,state", 0],
    ["gh issue view 171 --json title,body,comments > f.json", 0],
    ["gh issue view 171 --json body --jq .body > /tmp/171.md 2>&1", 0],
    ["gh issue view 171 --json body | jq -r .body > b.md", 0],
    ["gh issue view 171 --web", 0],
    ["gh issue view 171 --json comments --jq '.comments[-1].body'", 0],
    ["gh issue view 171 --json comments --jq '.comments[2].body'", 0],
    [
      "gh api -H 'Cache-Control: no-cache' repos/o/r/issues/171 --jq .issue_dependencies_summary.blocked_by",
      0,
    ],
    ["gh issue view 171 --json blockedBy --jq '[.blockedBy.nodes[]]'", 0],
    ["gh pr view 42 --json title", 0],
    // From #179's spec review: text that isn't run, spacing and quoting.
    ['git commit -m "Refuse gh issue view 171 --json body"', 0],
    ["echo 'gh issue view 171; gh api repos/o/r/issues/171'", 0],
    [
      'gh issue create --title "gh issue view 1 prints the body" --body-file f.md',
      0,
    ],
    ["gh issue view 171 --json  body", 2],
    ["gh api repos/o/r/issues/171 --jq '.title, .body'", 2],
    ['gh api repos/o/r/issues/171 -q ".title,.body"', 2],
    ['gh issue view 171 --json comments --jq ".comments[-1].body"', 0],
    ["gh issue view 171 --json title,body --jq .title", 0],
    ["gh issue view 171 --json title,body --jq '.title, .body'", 2],
    ["gh issue view 171 --json body --jq .", 2],
    ['echo "$(gh issue view 171 --json body)"', 2],
    ["gh api --method POST repos/o/r/issues/171/comments -f body=hi", 0],
    ["gh api -X PATCH repos/o/r/issues/171 -f body=hi", 0],
    ["gh api repos/o/r/issues/171/comments -F body=@f.md", 0],
    ["npm run -s ticket -- 171", 0],
    [`gh issue view 171 --json title,body,comments --jq '${BRIEF_QUERY}'`, 0],
  ])("ticket-brief.sh on %s exits %i", (command, status) => {
    expect(runHook("ticket-brief.sh", command).status).toBe(status);
  });

  // The sweep and the briefs read tickets on purpose (#179).
  test.each([
    "gh issue view 171",
    "gh issue view 171 --json body --jq .body",
    "gh api repos/o/r/issues/171",
  ])("ticket-brief.sh lets a subagent run %s", (command) => {
    expect(
      runHook("ticket-brief.sh", command, DENYLIST, { agentId: "a1" }).status,
    ).toBe(0);
  });

  test("ticket-brief.sh names the ticket script", () => {
    for (const command of [
      "gh issue view 171",
      "gh issue view 171 --comments",
      "gh issue view 123 --json title,body,labels,comments",
    ]) {
      expect(runHook("ticket-brief.sh", command).stderr).toContain(
        "npm run -s ticket -- <n>",
      );
    }
  });

  // Six whole reads of ticket-workflow.md (#162 to #177) and #171's glossary
  // line range (+3.3k): step 1 rules out both.
  test.each([
    ["command cat docs/agents/ticket-workflow.md", 2],
    ["cat docs/agents/ticket-workflow.md", 2],
    ["bat docs/agents/ticket-workflow.md", 2],
    ["less docs/agents/ticket-workflow.md", 2],
    ["head -80 docs/agents/ticket-workflow.md", 2],
    ["tail -n 40 docs/agents/ticket-workflow.md", 2],
    ["git status && cat docs/agents/ticket-workflow.md | grep -n x", 2],
    ["cat < docs/agents/ticket-workflow.md", 2],
    ["cat docs/agents/ticket-*.md", 2],
    ["nl docs/agents/ticket-workflow.md", 2],
    ["awk 1 docs/agents/ticket-workflow.md", 2],
    ["sed -n p docs/agents/ticket-workflow.md", 2],
    ["sed '' docs/agents/ticket-workflow.md", 2],
    ["grep '' docs/agents/ticket-workflow.md", 2],
    ["grep -n . docs/agents/ticket-workflow.md", 2],
    ["sed -n '/^## 2\\./,/^## 3\\./p' docs/agents/ticket-workflow.md", 0],
    ["grep -n '^## ' docs/agents/ticket-workflow.md", 0],
    ["sed -n 1,999p docs/agents/sweep.md", 0],
    // In #179's retro a one-line read of the workflow was refused: only a
    // whole read of it is, where a line range of the glossary is.
    ["sed -n 48p docs/agents/ticket-workflow.md", 0],
    ["awk 'NR>=7 && NR<=22' docs/agents/ticket-workflow.md", 0],
    ["sed -n '1,$p' docs/agents/ticket-workflow.md", 2],
    // From #192's spec review: an escaped `$` runs to the last line too.
    ['sed -n "30,\\$p" docs/agents/ticket-workflow.md', 2],
    ["sed -n 294,350p GLOSSARY.md", 2],
    ["sed -n '294,350p' GLOSSARY.md", 2],
    ["sed -ne 294,350p GLOSSARY.md", 2],
    ['sed -n -e "294p" GLOSSARY.md', 2],
    ["sed -n 294,350p < GLOSSARY.md", 2],
    ["head -60 GLOSSARY.md", 2],
    ["tail -n +294 GLOSSARY.md", 2],
    ["awk 'NR>=294 && NR<=350' GLOSSARY.md", 2],
    ["command cat GLOSSARY.md", 2],
    ["bat GLOSSARY.md", 2],
    ["grep -n '' GLOSSARY.md | sed -n 294,350p", 2],
    ["grep -n -A2 '^\\*\\*Award\\*\\*' GLOSSARY.md", 0],
    ["grep -n '^\\*\\*' GLOSSARY.md", 0],
    ["grep -n -i '^_Avoid_:.*\\bwriter\\b' GLOSSARY.md", 0],
    ["git diff GLOSSARY.md", 0],
    // From #179's spec review: what runs a command, and other readers. The
    // forms that hand the file from elsewhere go through at HEAD, on Watch
    // since #195's triage (parallel since #196).
    ...runnerRows("cat", "docs/agents/ticket-workflow.md", [
      "npx cat docs/agents/ticket-workflow.md",
      "echo docs/agents/ticket-workflow.md | xargs cat",
      "find docs/agents -name ticket-workflow.md -exec cat {} \\;",
      "echo docs/agents/ticket-workflow.md | parallel cat {}",
      'for f in docs/agents/ticket-workflow.md; do cat "$f"; done',
    ]),
    ["/bin/cat docs/agents/ticket-workflow.md", 2],
    ["nice -n 5 head -80 docs/agents/ticket-workflow.md", 2],
    ["tr a a < docs/agents/ticket-workflow.md", 2],
    ["cut -c1-9999 docs/agents/ticket-workflow.md", 2],
    ["paste docs/agents/ticket-workflow.md", 2],
    ["grep -v zzzz docs/agents/ticket-workflow.md", 2],
    ['rg "" GLOSSARY.md', 2],
    ["rg -n -A2 '^\\*\\*Award\\*\\*' GLOSSARY.md", 0],
    ["git commit -m 'Read GLOSSARY.md, never sed -n 1,9p GLOSSARY.md'", 0],
    // An in-place edit isn't a read; edit-with-edit.sh speaks to it.
    ["sed -i '' -e 's/a/b/' GLOSSARY.md", 0],
    ["printf 'x\\n' >> GLOSSARY.md", 0],
  ])("docs-by-section.sh on %s exits %i", (command, status) => {
    expect(runHook("docs-by-section.sh", command).status).toBe(status);
  });

  // In #165 a `sed -n 97,135p` of the module map, clipped with `cut`, read the
  // test seams whole (about 6.2k): a sed range of the map is 10 lines at most,
  // clipped or not (#192).
  const map165 =
    "sed -n 7p docs/agents/module-map.md; sed -n 48p docs/agents/module-map.md; sed -n 52,53p docs/agents/module-map.md; sed -n 66,68p docs/agents/module-map.md; sed -n 97,135p docs/agents/module-map.md | cut -c1-600";
  test.each([
    [map165, 2],
    ["sed -n 97,107p docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n '97,135p' docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n '97,$p' docs/agents/module-map.md", 2],
    ["sed -n 97,+20p docs/agents/module-map.md", 2],
    ["sed -n 97,+10p docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n '97, 107p' docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n -e 48p -e 97,135p docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n '48p;97,135p' docs/agents/module-map.md | cut -c1-200", 2],
    ["sed --quiet 97,135p docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n 97,135p < docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n 97,135p docs/agents/module-*.md | cut -c1-200", 2],
    // What runs it. The forms that hand the file from elsewhere go through at
    // HEAD, on Watch since #195's triage (parallel since #196).
    ...runnerRows("sed -n 97,135p", "docs/agents/module-map.md", [
      "npx sed -n 97,135p docs/agents/module-map.md",
      "echo docs/agents/module-map.md | xargs sed -n 97,135p",
      "find docs/agents -name module-map.md -exec sed -n 97,135p {} \\;",
      "echo docs/agents/module-map.md | parallel sed -n 97,135p {}",
      'for f in docs/agents/module-map.md; do sed -n 97,135p "$f"; done',
    ]),
    // From #192's reviews: an escaped `$`, other globs, a second file, and
    // the flag list in docs/agents/workflow/hooks.md.
    ['sed -n "97,\\$p" docs/agents/module-map.md', 2],
    ["sed -n 97,\\$p docs/agents/module-map.md", 2],
    ["sed -n 97,135p docs/agents/module-ma?.md | cut -c1-200", 2],
    ["sed -n 97,135p docs/agents/module-ma[p].md | cut -c1-200", 2],
    [
      "sed -n 97,135p docs/agents/module-map.md docs/agents/ticket-workflow.md | cut -c1-200",
      2,
    ],
    ["sed --silent 97,135p docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -En 97,135p docs/agents/module-map.md | cut -c1-200", 2],
    // Read whole: no address, `1,$`, or no -n (sed prints every line).
    ["sed -n p docs/agents/module-map.md | cut -c1-200", 2],
    ["sed '' docs/agents/module-map.md | cut -c1-200", 2],
    ["sed 97,98d docs/agents/module-map.md | cut -c1-200", 2],
    ["sed 48p docs/agents/module-map.md | cut -c1-200", 2],
    ["sed -n 97,106p docs/agents/module-map.md | cut -c1-200", 0],
    ["sed -n 97,+9p docs/agents/module-map.md | cut -c1-200", 0],
    ["sed -n 97,+5p docs/agents/module-map.md", 0],
    ["sed -n 48p docs/agents/module-map.md", 0],
    ["sed -n 107,97p docs/agents/module-map.md | cut -c1-200", 0],
    [
      "sed -n 7p docs/agents/module-map.md; sed -n 52,53p docs/agents/module-map.md",
      0,
    ],
    ["sed -n '/lineup\\.ts/p' docs/agents/module-map.md | cut -c1-200", 0],
    ["grep -n foo docs/agents/module-map.md | cut -c1-200", 0],
    ["sed -i '' -e 's/a/b/' docs/agents/module-map.md", 0],
    ["git commit -m 'never sed -n 97,135p docs/agents/module-map.md'", 0],
    ["echo 'sed -n 97,135p docs/agents/module-map.md'", 0],
    // Other readers of the map are long-line-docs.sh's (out of #192's scope).
    ["head -40 docs/agents/module-map.md | cut -c1-200", 0],
  ])("docs-by-section.sh on the map's %s exits %i", (command, status) => {
    expect(runHook("docs-by-section.sh", command).status).toBe(status);
  });

  test("docs-by-section.sh lets a subagent read a long range of the map", () => {
    expect(
      runHook("docs-by-section.sh", map165, DENYLIST, { agentId: "a1" }).status,
    ).toBe(0);
  });

  test.each([
    ["docs/agents/ticket-workflow.md", {}, 2],
    ["docs/agents/ticket-workflow.md", { offset: 7 }, 2],
    ["GLOSSARY.md", { offset: 294, limit: 56 }, 2],
    ["GLOSSARY.md", { offset: 294 }, 2],
    ["GLOSSARY.md", { limit: 40 }, 2],
    ["GLOSSARY.md", { offset: 294, limit: 1 }, 0],
    ["docs/agents/module-map.md", { offset: 18, limit: 9 }, 2],
    ["docs/agents/module-map.md", { offset: 18 }, 2],
    ["docs/agents/module-map.md", { offset: 18, limit: 1 }, 0],
    ["docs/agents/sweep.md", { offset: 18, limit: 9 }, 0],
    ["docs/agents/ticket-workflow.md", { limit: 2000 }, 2],
    [
      "docs/agents/ticket-workflow.md",
      {
        offset: 1,
        limit: readFileSync(
          join(ROOT, "docs/agents/ticket-workflow.md"),
          "utf8",
        )
          .trimEnd()
          .split("\n").length,
      },
      2,
    ],
    ["docs/agents/../agents/ticket-workflow.md", {}, 2],
    ["docs/agents/../agents/module-map.md", { offset: 18, limit: 9 }, 2],
  ])(
    "docs-by-section.sh on a Read of %s with %o exits %i",
    (path, range, status) => {
      expect(runRead("docs-by-section.sh", path, range).status).toBe(status);
    },
  );

  test("docs-by-section.sh lets a subagent read them whole", () => {
    expect(
      runRead(
        "docs-by-section.sh",
        "GLOSSARY.md",
        { offset: 294, limit: 56 },
        "a1",
      ).status,
    ).toBe(0);
    expect(
      runRead("docs-by-section.sh", "docs/agents/ticket-workflow.md", {}, "a1")
        .status,
    ).toBe(0);
    expect(
      runHook("docs-by-section.sh", "sed -n 294,350p GLOSSARY.md", DENYLIST, {
        agentId: "a1",
      }).status,
    ).toBe(0);
  });

  // In #165 one `sed -n 1,66p` read steps 1 to 3 at once (about 5k): a line
  // range of the workflow stays inside one step (#191).
  test.each([
    ["sed -n 7,12p docs/agents/ticket-workflow.md", 2],
    ["sed -n 6,10p docs/agents/ticket-workflow.md", 2],
    ["sed -n '6,8p;12,16p' docs/agents/ticket-workflow.md", 2],
    ["sed -n 3,6p docs/agents/ticket-workflow.md", 2],
    ["sed -n 5,9p docs/agents/ticket-workflow.md", 0],
    ["sed -n 11,13p docs/agents/ticket-workflow.md", 0],
    ["sed -n 10p docs/agents/ticket-workflow.md", 0],
    ["sed -n '6,8p;11,13p' docs/agents/ticket-workflow.md", 0],
    ["sed -n '/^## 2\\./,/^## 3\\./p' docs/agents/ticket-workflow.md", 0],
    ["awk 'NR>=7 && NR<=12' docs/agents/ticket-workflow.md", 0],
    // Other spellings of a crossing range.
    ["sed -n '7,12p' docs/agents/ticket-workflow.md", 2],
    ['sed -n "7,12p" docs/agents/ticket-workflow.md', 2],
    ["sed -ne 7,12p docs/agents/ticket-workflow.md", 2],
    ["sed -n -e 6,8p -e 12,16p docs/agents/ticket-workflow.md", 2],
    ["sed -n '7,12{p;}' docs/agents/ticket-workflow.md", 2],
    ["sed -n '12,$p' docs/agents/ticket-workflow.md", 2],
    ["sed -n 7,+5p docs/agents/ticket-workflow.md", 2],
    ["sed -n '7, 12p' docs/agents/ticket-workflow.md", 2],
    ["sed -n '7 ,12p' docs/agents/ticket-workflow.md", 2],
    ["sed 7,12p docs/agents/ticket-workflow.md", 2],
    ["sed -n 7,12p < docs/agents/ticket-workflow.md", 2],
    // Without -n, sed prints every line besides what its script adds.
    ["sed 7,8p docs/agents/ticket-workflow.md", 2],
    ["sed '8,9d' docs/agents/ticket-workflow.md", 2],
    ["sed -e 7,8p docs/agents/ticket-workflow.md", 2],
    ["sed -E 's/a/b/' docs/agents/ticket-workflow.md", 2],
    ["sed -En 7,8p docs/agents/ticket-workflow.md", 0],
    ["sed --quiet 7,8p docs/agents/ticket-workflow.md", 0],
    ["sed -e 7,8p -n docs/agents/ticket-workflow.md", 0],
    // What runs it, and where it finds the file. The forms that hand the file
    // from elsewhere go through at HEAD, on Watch since #195's triage
    // (parallel since #196).
    ...runnerRows("sed -n 7,12p", "docs/agents/ticket-workflow.md", [
      "npx sed -n 7,12p docs/agents/ticket-workflow.md",
      "echo docs/agents/ticket-workflow.md | xargs sed -n 7,12p",
      "find docs/agents -name ticket-workflow.md -exec sed -n 7,12p {} \\;",
      "echo docs/agents/ticket-workflow.md | parallel sed -n 7,12p {}",
      'for f in docs/agents/ticket-workflow.md; do sed -n 7,12p "$f"; done',
    ]),
    ["git status; sed -n 7,12p docs/agents/ticket-workflow.md | head", 2],
    ["sed -n 7,12p docs/agents/ticket-*.md", 2],
    // A range of another doc, and an in-place edit, aren't the workflow's.
    ["sed -n 7,12p docs/agents/sweep.md", 0],
    ["sed -i '' -e '7,12s/a/b/' docs/agents/ticket-workflow.md", 0],
    ["git commit -m 'never sed -n 7,12p docs/agents/ticket-workflow.md'", 0],
    ["echo 'sed -n 7,12p docs/agents/ticket-workflow.md'", 0],
  ])("docs-by-section.sh on the fixture's %s exits %i", (command, status) => {
    expect(
      runHook("docs-by-section.sh", command, DENYLIST, {
        projectDir: WORKFLOW_PROJECT,
      }).status,
    ).toBe(status);
  });

  test.each([
    [{ offset: 7, limit: 6 }, 2],
    [{ offset: 6, limit: 5 }, 2],
    [{ offset: 3, limit: 4 }, 2],
    [{ limit: 6 }, 2],
    [{ offset: 5, limit: 5 }, 0],
    [{ offset: 11, limit: 3 }, 0],
    [{ offset: 10, limit: 1 }, 0],
    [{ limit: 4 }, 0],
  ])(
    "docs-by-section.sh on a Read of the fixture workflow with %o exits %i",
    (range, status) => {
      expect(runRead("docs-by-section.sh", WORKFLOW, range).status).toBe(
        status,
      );
    },
  );

  test("docs-by-section.sh lets a subagent read across steps", () => {
    expect(
      runRead("docs-by-section.sh", WORKFLOW, { offset: 7, limit: 6 }, "a1")
        .status,
    ).toBe(0);
    expect(
      runHook(
        "docs-by-section.sh",
        "sed -n 7,12p docs/agents/ticket-workflow.md",
        DENYLIST,
        { agentId: "a1", projectDir: WORKFLOW_PROJECT },
      ).status,
    ).toBe(0);
  });

  test("docs-by-section.sh names the form to use", () => {
    expect(
      runHook(
        "docs-by-section.sh",
        "command cat docs/agents/ticket-workflow.md",
      ).stderr,
    ).toContain(
      "sed -n '/^## 2\\./,/^## 3\\./p' docs/agents/ticket-workflow.md",
    );
    expect(
      runRead("docs-by-section.sh", "docs/agents/ticket-workflow.md").stderr,
    ).toContain(
      "sed -n '/^## 2\\./,/^## 3\\./p' docs/agents/ticket-workflow.md",
    );
    for (const stderr of [
      runHook("docs-by-section.sh", "sed -n 294,350p GLOSSARY.md").stderr,
      runRead("docs-by-section.sh", "GLOSSARY.md", { offset: 294, limit: 56 })
        .stderr,
      runRead("read-by-outline.sh", "GLOSSARY.md").stderr,
    ]) {
      expect(stderr).toContain("grep -n -A2 '^\\*\\*<Term>\\*\\*' GLOSSARY.md");
      expect(stderr).toContain("grep -n '^\\*\\*' GLOSSARY.md");
      expect(stderr).not.toContain("sed -n a,bp");
    }
    for (const stderr of [
      runRead("docs-by-section.sh", "docs/agents/module-map.md", {
        offset: 18,
        limit: 9,
      }).stderr,
      runHook(
        "docs-by-section.sh",
        "sed -n 97,107p docs/agents/module-map.md | cut -c1-200",
      ).stderr,
    ]) {
      expect(stderr).toContain(
        "grep -n -i -E '<names>' docs/agents/module-map.md | cut -c1-200",
      );
    }
  });

  // In #120 an `echo ===` between two mutate calls stopped the second. In #93
  // a loop check matched a heredoc's `for (` line, so mutate runs alone.
  test.each([
    ["npm run -s mutate -- src/a.ts 'x' 'y' test/a.test.ts", 0],
    ["npm run -s mutate -- f 'a || b; c' \"d && $(e)\" t 2>&1", 0],
    ["npm run -s mutate -- f 'a' 'b' t && npm run mutate -- f 'c' 'd' t", 2],
    ["for m in a b; do npm run -s mutate -- f $m t; done", 2],
    ["cd src && npm run -s mutate -- f 'a' 'b' t", 2],
    ["node x.mjs\nnpm run -s mutate -- f 'a' 'b' t", 2],
    ["npm run -s mutate -- f 'a' 'b' t | tail -3", 2],
    ["npm run -s format && npx vitest run test/a.test.ts", 0],
  ])("mutate-one.sh on %s exits %i", (command, status) => {
    expect(runHook("mutate-one.sh", command).status).toBe(status);
  });

  // In #176's retro `npx prettier --write` downloaded Prettier to format a
  // file; the repo formats with Biome.
  test.each([
    ["npx prettier --write scripts/mutate.ts", 2],
    ["npx -y prettier@3 --check .", 2],
    ["npx --yes -- prettier x.ts", 2],
    ["npm exec prettier x.ts", 2],
    ["npm x -- prettier x.ts", 2],
    ["pnpm dlx prettier x.ts", 2],
    ["yarn dlx prettier x.ts", 2],
    ["bunx prettier x.ts", 2],
    ["prettier --write x.ts", 2],
    ["./node_modules/.bin/prettier x.ts", 2],
    ["git status && npx prettier --write x.ts", 2],
    ["git status; prettier x.ts", 2],
    ["git status\nnpx prettier x.ts", 2],
    ["echo $(npx prettier --version)", 2],
    ["ls | xargs prettier --write", 2],
    ["env CI=1 npx prettier x.ts", 2],
    ["npm run -s format", 0],
    ["npx biome check --write .", 0],
    ["grep -rn prettier docs/agents", 0],
    ["git commit -F /tmp/msg.txt", 0],
    ["npm ls prettier", 0],
    // Its review: forms that run it, and text that only names it.
    ["CI=1 npx prettier --write x.ts", 2],
    ["pnpm prettier x.ts", 2],
    ["yarn prettier x.ts", 2],
    ["bun x prettier x.ts", 2],
    ["git ls-files | xargs -n 1 npx prettier --write", 2],
    ["find src -name '*.ts' -exec npx prettier --write {} +", 2],
    ["timeout 60 npx prettier x.ts", 2],
    ["if true; then npx prettier x.ts; fi", 2],
    ["{ npx prettier x.ts; }", 2],
    ["! npx prettier --check x.ts", 2],
    ['git commit -m "Retro: `npx prettier` ran"', 2],
    ['echo "$(npx prettier --version)"', 2],
    ["sh <<EOF\nnpx prettier x.ts\nEOF", 2],
    // The runner list (#196). A backslash before the name and a parallel go
    // through at HEAD, put on Watch in #196.
    ...runnerRows("prettier --write", "src/x.ts", [
      "\\prettier --write src/x.ts",
      "echo src/x.ts | parallel prettier --write {}",
    ]),
    ["git commit -m 'Retro: `npx prettier --write` downloaded it'", 0],
    ['git commit -m "Use Biome; prettier rewraps differently"', 0],
    ["gh pr create --body-file - <<'EOF'\nprettier was used\nEOF", 0],
    ["grep -rnE '(prettier|biome)' docs", 0],
    ["command -v prettier", 0],
  ])("biome-format.sh on %s exits %i", (command, status) => {
    expect(runHook("biome-format.sh", command).status).toBe(status);
  });

  // In #96 a tester's name turned up in issue edit history and main's history.
  test.each([
    [`gh issue comment 96 --body-file ${BODY}`, 2],
    [`gh issue create --title Week -F ${BODY}`, 2],
    [`gh api graphql -f query='mutation' -F body=@${BODY}`, 2],
    ["gh issue edit 96 --body 'Zorblax, Quix-week'", 2],
    ["gh issue comment 96 --body 'Quix-week 8, run by rikhin99'", 0],
    ["gh issue comment 96 --body 'Zorblaxes and The Mob'", 0],
    ["gh issue list --search Zorblax", 0],
  ])("denylist-gh.sh on %s exits %i", (command, status) => {
    expect(runHook("denylist-gh.sh", command).status).toBe(status);
  });

  // In #147 a body file named by `~` or a relative path went out unchecked,
  // since the hook looked for it from its own folder. `gh` reads it from the
  // Bash call's folder, with `~` expanded by the shell.
  test.each([
    ["gh issue comment 1 --body-file c.md", 2],
    ["gh issue comment 1 --body-file clean.md", 0],
    ["gh issue comment 1 --body-file ~/c.md", 2],
    ["gh issue comment 1 --body-file ~/clean.md", 0],
    ["gh issue create --title Week -F ~/c.md", 2],
    ["gh api graphql -f query='mutation' -F body=@c.md", 2],
    ["gh api graphql -f query='mutation' -F id=123", 0],
    ["gh api graphql -f query='mutation' -F labels[]=bug -F x.y=1", 0],
    ["gh issue comment 1 --body-file - <<'EOF'\nWeek 8 went to form.\nEOF", 0],
    ["gh issue comment 1 --body-file - <<'EOF'\nZorblax won\nEOF", 2],
  ])(
    "denylist-gh.sh from the call's folder on %s exits %i",
    (command, status) => {
      const run = runHook("denylist-gh.sh", command, DENYLIST, {
        cwd: CALL_DIR,
        home: CALL_HOME,
      });
      expect(run.status).toBe(status);
    },
  );

  const UNCHECKED =
    "so its text wasn't checked for real names: write the file there first, or name it by its absolute path.";
  test.each([
    [
      "gh issue comment 1 --body-file ~/missing.md",
      `~/missing.md at ${CALL_HOME}/missing.md`,
    ],
    [
      "gh issue comment 1 --body-file missing.md",
      `missing.md at ${CALL_DIR}/missing.md`,
    ],
    [
      "gh api graphql -f query='mutation' -F body=@missing.md",
      `missing.md at ${CALL_DIR}/missing.md`,
    ],
    [
      "gh issue comment 1 --body-file /nowhere-147/missing.md",
      "/nowhere-147/missing.md",
    ],
  ])("denylist-gh.sh refuses %s, naming the body file", (command, named) => {
    const run = runHook("denylist-gh.sh", command, DENYLIST, {
      cwd: CALL_DIR,
      home: CALL_HOME,
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toBe(
      `denylist-gh.sh couldn't read the body file ${named}, ${UNCHECKED}\n`,
    );
  });

  // In #153 a body went out unread from a pipe or a redirect, a `~` the shell
  // leaves as it is (gh then reads a folder named `~`), a relative path after
  // a `cd`, and gh api's --input. Where the hook can't tell what gh reads, it
  // refuses.
  const fromCall = (command: string) =>
    runHook("denylist-gh.sh", command, DENYLIST, {
      cwd: CALL_DIR,
      home: CALL_HOME,
    });
  test.each([
    ["command cat c.md | gh issue comment 1 --body-file -", 2],
    ["gh issue comment 1 --body-file - < c.md", 2],
    ["gh issue create --title Week -F - < clean.md", 2],
    ["command cat clean.md | gh api repos/o/r/issues/1/comments --input -", 2],
    ["gh api graphql -F query=@- < clean.md", 2],
    ["gh issue comment 1 --body-file - <<'EOF' < c.md\nWeek 8.\nEOF", 2],
    ['gh issue comment 1 --body-file - <<<"$(command cat c.md)"', 2],
    ["command cat c.md | gh issue comment 1 --body-file - # <<", 2],
    ["command cat c.md | gh issue comment 1 --body-file - && cat <<X\nX", 2],
    ["command cat c.md - <<X | gh issue comment 1 --body-file -\nX", 2],
    ["gh issue comment 1 --body-file /dev/stdin < c.md", 2],
    ["gh issue comment 1 --body-file /dev/fd/0 < c.md", 2],
    ["gh issue comment 1 --body-file - <<'EOF' | tee\nWeek 8.\nEOF", 0],
    ["gh issue comment 1 --body-file - --title x <<-EOF\nWeek 8.\nEOF", 0],
    ["gh issue comment 1 --body-file '~/clean.md'", 2],
    ['gh issue comment 1 --body-file "~/clean.md"', 2],
    ["gh issue comment 1 --body-file=~/clean.md", 2],
    ["gh api graphql -f query='mutation' -F body=@~/clean.md", 2],
    ["cd sub && gh issue comment 1 --body-file clean.md", 2],
    ["cd /tmp; gh api graphql -f query='mutation' -F body=@clean.md", 2],
    ["pushd sub && gh issue comment 1 --body-file clean.md", 2],
    ["echo thigh && cd sub && gh issue comment 1 --body-file clean.md", 2],
    [
      "gh issue comment 1 --body-file clean.md; cd sub; gh issue comment 2 --body-file clean.md",
      2,
    ],
    ["gh api repos/o/r/issues/1/comments --input c.md", 2],
    ["gh api repos/o/r/issues/1/comments --input clean.md", 0],
    ["gh api repos/o/r/issues/1/comments --input missing.md", 2],
    [`cd sub && gh issue comment 1 --body-file ${CALL_DIR}/clean.md`, 0],
    [`cd sub && gh issue comment 1 --body-file ${CALL_DIR}/c.md`, 2],
    ["cd sub && gh issue comment 1 --body-file ~/clean.md", 0],
    ["gh issue comment 1 --body-file clean.md && cd sub", 0],
  ])("denylist-gh.sh on the body gh reads, %s exits %i", (command, status) => {
    expect(fromCall(command).status).toBe(status);
  });

  const CHECKED_NOT = "so its text wasn't checked for real names:";
  const STDIN = `since only a heredoc's text is part of the command, ${CHECKED_NOT} write the body to a file and name it by its absolute path, or send it as a heredoc.`;
  const TILDE = `since the shell leaves a quoted ~, or one after = or @, as it is and gh then reads a folder named ~, ${CHECKED_NOT} name the file by its absolute path.`;
  const CD = `since the command runs cd or pushd before gh, ${CHECKED_NOT} name the file by its absolute path.`;
  const TRAILING = `since nothing follows it and a command such as xargs may add one, ${CHECKED_NOT} name the file in the command by its absolute path.`;
  test.each([
    [
      "command cat c.md | gh issue comment 1 --body-file -",
      `couldn't read the body --body-file - takes from stdin, ${STDIN}`,
    ],
    [
      "gh issue create --title Week -F - < clean.md",
      `couldn't read the body -F - takes from stdin, ${STDIN}`,
    ],
    [
      "command cat clean.md | gh api repos/o/r/issues/1/comments --input -",
      `couldn't read the body --input - takes from stdin, ${STDIN}`,
    ],
    [
      "gh issue comment 1 --body-file /dev/stdin < c.md",
      `couldn't read the body --body-file /dev/stdin takes from stdin, ${STDIN}`,
    ],
    [
      "gh issue comment 1 --body-file '~/clean.md'",
      `couldn't tell which file --body-file '~/clean.md' names, ${TILDE}`,
    ],
    [
      'gh issue comment 1 --body-file "~/clean.md"',
      `couldn't tell which file --body-file "~/clean.md" names, ${TILDE}`,
    ],
    [
      "gh issue comment 1 --body-file=~/clean.md",
      `couldn't tell which file --body-file=~/clean.md names, ${TILDE}`,
    ],
    [
      "gh api graphql -f query='mutation' -F body=@~/clean.md",
      `couldn't tell which file -F body=@~/clean.md names, ${TILDE}`,
    ],
    [
      "cd sub && gh issue comment 1 --body-file clean.md",
      `couldn't tell which file --body-file clean.md names, ${CD}`,
    ],
    [
      "pushd sub && gh api graphql -F body=@clean.md",
      `couldn't tell which file -F body=@clean.md names, ${CD}`,
    ],
    [
      "gh api repos/o/r/issues/1/comments --input missing.md",
      `couldn't read the body file missing.md at ${CALL_DIR}/missing.md, ${CHECKED_NOT} write the file there first, or name it by its absolute path.`,
    ],
    [
      "gh release create v1 --notes-file - < clean.md",
      `couldn't read the body --notes-file - takes from stdin, ${STDIN}`,
    ],
    [
      "gh release create v1 --notes-file '~/clean.md'",
      `couldn't tell which file --notes-file '~/clean.md' names, ${TILDE}`,
    ],
    [
      "cd sub && gh release create v1 --notes-file clean.md",
      `couldn't tell which file --notes-file clean.md names, ${CD}`,
    ],
    [
      "gh release create v1 --notes-file missing.md",
      `couldn't read the body file missing.md at ${CALL_DIR}/missing.md, ${CHECKED_NOT} write the file there first, or name it by its absolute path.`,
    ],
    ...["--body-file", "-F", "--notes-file", "--input", "--field"].map(
      (flag): [string, string] => [
        `echo c.md | xargs gh api repos/o/r/issues ${flag}`,
        `couldn't tell which file ${flag} names, ${TRAILING}`,
      ],
    ),
  ])("denylist-gh.sh refuses %s, saying why", (command, message) => {
    const run = fromCall(command);
    expect(run.status).toBe(2);
    expect(run.stderr).toBe(`denylist-gh.sh ${message}\n`);
  });

  // In #147 and #153 the hook refused a body-file flag named only in quoted
  // text or a heredoc, and let one through written in quotes or after a tab
  // (#155). Text a shell runs, or that becomes words (an unquoted $X, xargs),
  // is still read as a command.
  test.each([
    ['gh issue create --title "x --body-file -, y" --body z', 0],
    ["gh issue create --title 'see -F foo' --body z", 0],
    ['gh issue comment 1 --body "use --body-file to send it"', 0],
    ["cat > s.sh <<EOF\ngh issue comment 1 --body-file nothere.md\nEOF", 0],
    ['gh issue comment 1 --body "see --input x" --body-file clean.md', 0],
    [
      'gh issue comment 1 --body "use --body-file - here" --body-file clean.md',
      0,
    ],
    ['gh issue comment 1 --title "go cd here" --body-file clean.md', 0],
    [
      "cat > s.sh <<'EOF'\ncd sub\nEOF\ngh issue comment 1 --body-file clean.md",
      0,
    ],
    ["gh issue comment 1 --body x # --body-file nothere.md", 0],
    [
      "gh issue comment 1 --body \"$(cat <<'EOF'\nuse --body-file x)\nEOF\n)\"",
      0,
    ],
    [
      "cat > s.sh <<'EOF'\n$(gh issue comment 1 --body-file nothere.md)\nEOF",
      0,
    ],
    ['gh issue create --title "Zorblax --body-file -, y" --body z', 2],
    ["gh issue comment 1 --body \"$(cat <<'EOF'\nZorblax won\nEOF\n)\"", 2],
    ["bash -c 'gh issue comment 1 --body-file nothere.md'", 2],
    ["bash <<EOF\ngh issue comment 1 --body-file nothere.md\nEOF", 2],
    [`bash -c 'gh issue comment 1 --body-file ${CALL_DIR}/clean.md'`, 0],
    [`bash -c 'gh issue comment 1 --body-file ${CALL_DIR}/c.md'`, 2],
    ["bash -c 'cd sub && gh issue comment 1 --body-file clean.md'", 2],
    ["eval 'gh issue comment 1 --body-file nothere.md'", 2],
    ['zsh -c "gh issue comment 1 --body-file nothere.md"', 2],
    ["/bin/sh -ec 'gh issue comment 1 --body-file nothere.md'", 2],
    ["echo 'gh issue comment 1 --body-file c.md' | sh", 2],
    ["echo '--body-file c.md' | xargs gh issue comment 1", 2],
    ["X='--body-file c.md'; gh issue comment 1 $X", 2],
    ["gh issue comment 1 $(echo '--body-file c.md')", 2],
    [`a=('--body-file c.md'); gh issue comment 1 \${a[@]}`, 2],
    [`read -ra a <<< '--body-file c.md'; gh issue comment 1 "\${a[@]}"`, 2],
    ["env -S 'gh issue comment 1 --body-file c.md'", 2],
    ["source /dev/stdin <<EOF\ngh issue comment 1 --body-file c.md\nEOF", 2],
    [". /dev/stdin <<EOF\ngh issue comment 1 --body-file c.md\nEOF", 2],
    ["cat > s.sh <<EOF\n$(gh issue comment 1 --body-file c.md)\nEOF", 2],
    ["cat > s.sh <<EOF\n`gh issue comment 1 --body-file c.md`\nEOF", 2],
    ["gh issue comment 1 '--body-file' c.md", 2],
    ["gh issue comment 1 '--body-file' clean.md", 0],
    ['gh issue comment 1 "--body-file" c.md', 2],
    ["gh issue comment 1 --body-file\tc.md", 2],
    ["gh issue comment 1 --body-file\tclean.md", 0],
    ['gh issue comment 1 --body-file"" c.md', 2],
    ["gh issue comment 1 \\--body-file c.md", 2],
    ["gh issue comment 1 $'--body-file' c.md", 2],
    ["gh issue comment 1 $'\\x2d-body-file' c.md", 2],
    ["gh issue create --title Week '-F' c.md", 2],
    ["gh issue create --title Week -Fc.md", 2],
    ["gh issue create --title Week -Fclean.md", 0],
    ["gh api repos/o/r/issues/1/comments '--input' c.md", 2],
    ["gh issue comment 1 --body-file a=c.md", 2],
    ["gh\tissue comment 1 --body-file c.md", 2],
    ['gh "issue" comment 1 --body-file c.md', 2],
    ["gh issue 'comment' 1 --body 'Zorblax won'", 2],
    ['g""h issue comment 1 --body-file c.md', 2],
    ["gh pr merge 1 --squash --body-file c.md", 2],
    ["gh pr merge 1 --squash --body 'Zorblax won'", 2],
    ["gh pr merge 1 --squash --body-file clean.md", 0],
    ['gh iss""ue comment 1 --body-file c.md', 2],
    [
      "python3 -c 'import os; os.system(\"gh issue comment 1 --body-file c.md\")'",
      2,
    ],
    ["perl -e 'system q(gh issue comment 1 --body-file c.md)'", 2],
    ["awk 'BEGIN{system(\"gh issue comment 1 --body-file c.md\")}'", 2],
    [
      'node -e \'require("child_process").execSync("gh issue comment 1 --body-file c.md")\'',
      2,
    ],
    ["X='gh issue comment 1 --body-file c.md'; $=X", 2],
    ["(( 1 << 2 ))\ngh issue comment 1 --body-file c.md", 2],
    ['echo "$((1<<2))"\ngh issue comment 1 --body-file c.md', 2],
    [`Y=\${X-"}"} && gh issue comment 1 --body-file c.md && Z=""`, 2],
    [
      `echo "$(case a in a) echo "'" ;; esac)" && gh issue comment 1 --body-file c.md && echo "'"`,
      2,
    ],
    ['gh issue comment 1 $"--body-file" c.md', 2],
    ["gh issue comment 1 {--body-file,} c.md", 2],
    ["gh issue create --title Week -F a=c.md", 2],
    ["gh api graphql --field body=@c.md", 2],
    ["gh api graphql --field=body=@c.md", 2],
    ["gh api graphql --field id=1", 0],
  ])(
    "denylist-gh.sh on a flag in or out of quotes, %s exits %i",
    (command, status) => {
      expect(fromCall(command).status).toBe(status);
    },
  );

  // At #158 an interpreter running a file made the hook read the call's quoted
  // text as commands, so a flag named in a title was refused. It still does
  // when the interpreter's code comes inline: a flag, stdin, or awk.
  const QUOTED_FLAG =
    ' && gh issue comment 1 --title "use --body-file x" --body y';
  const RUNS_A_FILE = [
    "node scripts/x.ts",
    "python3 scripts/x.py",
    "perl scripts/x.pl",
    "ruby scripts/x.rb",
  ];
  test.each([
    ...RUNS_A_FILE.map((head): [string, number] => [head, 0]),
    ["npx vitest run test/hooks.test.ts", 0],
    ["npm run -s format", 0],
    ["node -e 'console.log(1)'", 2],
    ["node -p '1'", 2],
    ["node --eval '1'", 2],
    ["python3 -c 'print(1)'", 2],
    ["perl -e 'print 1'", 2],
    ["awk '{print}' f", 2],
    ["echo 1 | python3", 2],
    ["node - < f", 2],
    ["node /dev/stdin < f", 2],
    ["node <<'EOF'\nconsole.log(1)\nEOF\ntrue", 2],
    ["python3 <<< 'print(1)'", 2],
    ["node --eval='1' arg", 2],
    ["python3 -uc 'print(1)'", 2],
    ["perl -ne 'print' f", 2],
    ["ruby -e 'p 1'", 2],
    ["php -r 'echo 1;'", 2],
    ["deno eval '1'", 2],
    ["env node -e '1'", 2],
    ["node scripts/x.ts -e '1'", 2],
    ["python3 -W ignore -c 'print(1)'", 2],
    ["python3 scripts/x.py < f", 2],
    ["cat f | node scripts/x.ts", 2],
    ["{ python3 -W ignore; } <<'EOF'\nprint(1)\nEOF\ntrue", 2],
    ["node", 2],
    ["node -", 2],
    ["python3 /dev/fd/0", 2],
    ["deno run -", 2],
    ["deno run --allow-all -", 2],
    ["{ deno run -; } <<'EOF'\nconsole.log(1)\nEOF\ntrue", 2],
    ["{ bun run -; } < f", 2],
    ["deno repl", 2],
    ["php --run 'echo 1.5;' in.txt", 2],
    ["php -R 'echo 1;' in.txt", 2],
    ["php -B 'echo 1;' in.txt", 2],
    ["php --process-code 'echo 1.5;' in.txt", 2],
    ["D=/dev; { node \"$D/stdin\"; } <<'EOF'\nconsole.log(1)\nEOF\ntrue", 2],
    ["node --input-type=module scripts/x.ts", 0],
    ...runnerRows("python3 -c", "'print(1)'"),
    ...runnerRows("node", "scripts/x.ts", [
      "npx node scripts/x.ts",
      "FOO=1 node scripts/x.ts",
      "env node scripts/x.ts",
      "timeout 5 node scripts/x.ts",
      "nice -n 5 node scripts/x.ts",
      "\\node scripts/x.ts",
      "/usr/bin/node scripts/x.ts",
      "cd scripts && node x.ts",
    ]),
  ])("denylist-gh.sh after %s and a quoted flag exits %i", (head, status) => {
    expect(fromCall(head + QUOTED_FLAG).status).toBe(status);
  });

  test("gh-body-files.ts prints no body file beside an interpreter running a file", () => {
    for (const head of RUNS_A_FILE) {
      const run = spawnSync(
        process.execPath,
        [join(ROOT, "scripts", "gh-body-files.ts")],
        {
          input: JSON.stringify({
            tool_input: { command: head + QUOTED_FLAG },
            cwd: CALL_DIR,
          }),
          env: { ...process.env, HOME: CALL_HOME },
          encoding: "utf8",
        },
      );
      expect([head, run.status, run.stdout]).toEqual([head, 0, ""]);
    }
  });

  // In #146's sweep a path through $X was read as a folder named `$X` (#155).
  test.each([
    `X=${CALL_DIR}; gh issue comment 1 --body-file $X/sub/clean.md`,
    `X=${CALL_DIR}; gh issue comment 1 --body-file "\${X}/clean.md"`,
    "gh issue comment 1 --body-file $(pwd)/clean.md",
    "gh issue comment 1 --body-file `pwd`/clean.md",
    "gh api graphql -F body=@$HOME/clean.md",
    "gh issue comment 1 --body-file <(command cat clean.md)",
    'gh release create v1 --notes-file "$X/n.md"',
  ])(
    "denylist-gh.sh refuses %s, saying it doesn't expand variables",
    (command) => {
      const run = fromCall(command);
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("doesn't expand shell variables");
      expect(run.stderr).toContain("write the path out in full");
    },
  );
  test("denylist-gh.sh names a path holding a variable as written", () => {
    const run = fromCall(
      `X=${CALL_DIR}; gh issue comment 1 --body-file $X/sub/clean.md`,
    );
    expect(run.stderr).toContain(
      "which file --body-file $X/sub/clean.md names",
    );
  });
  test("denylist-gh.sh refuses a command nested past what it reads", () => {
    const run = fromCall(
      `gh issue comment 1 --body x ${"$(".repeat(25)}true${")".repeat(25)}`,
    );
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("since it nests too deep");
  });
  test("denylist-gh.sh refuses when its parse doesn't run, saying what to check", () => {
    const run = spawnSync(join(ROOT, ".claude", "hooks", "denylist-gh.sh"), {
      input: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "gh issue comment 1 --body x" },
      }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: TMP, DENYLIST },
      encoding: "utf8",
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("check that node runs");
  });

  // At #155 a word the shell expands went unread where it could become a
  // body-file flag, or a `cd` before a relative body file (#157). The flag's
  // value and the first positional word (a number, tag, label or endpoint)
  // can't become a flag, so they pass.
  const ABS_CLEAN = `${CALL_DIR}/clean.md`;
  test.each([
    ["F=--body-file; gh issue comment 1 $F c.md", 2],
    ['F=--body-file; gh issue comment 1 "$F" c.md', 2],
    [`F=--body-file; gh issue comment 1 \${F} c.md`, 2],
    ["F=-F; gh issue comment 1 $F c.md", 2],
    ["F=--body-file=c.md; gh issue comment 1 $F", 2],
    ["gh issue comment 1 $(echo --body-file) c.md", 2],
    ["gh issue comment 1 `echo --body-file` c.md", 2],
    ["gh issue comment 1 --body-$X c.md", 2],
    ['gh issue comment 1 "--body-$X" c.md', 2],
    ["gh issue comment 1 '--body-'$X c.md", 2],
    ["gh issue comment 1 --$X c.md", 2],
    ["gh issue comment 1 -$X c.md", 2],
    ["gh issue comment 1 -w$X c.md", 2],
    [`gh issue comment 1 \${F:-} c.md`, 2],
    ["F=--body-file; gh issue comment 1 -- $F c.md", 2],
    ["F=--body-file; gh -R o/r issue comment 1 $F c.md", 2],
    ["F=--body-file; gh issue comment --repo o/r 1 $F c.md", 2],
    ["F=--body-file; gh pr review 1 --comment $F c.md", 2],
    ["F=--body-file; gh pr review 1 -c $F c.md", 2],
    ["F=--body-file; gh pr review 1 -a $F c.md", 2],
    ["F=--input; gh api repos/o/r/issues/1/comments $F c.md", 2],
    ["gh release create v1 --notes-$X c.md", 2],
    ["F=--body-file; bash -c 'gh issue comment 1 $F c.md'", 2],
    ...runnerRows("gh issue comment 1 $F", "c.md").map(
      ([form, status]): [string, number] => [`F=--body-file; ${form}`, status],
    ),
    [`\${X:-cd} sub && gh issue comment 1 --body-file clean.md`, 2],
    [`"\${X:-cd}" sub && gh issue comment 1 --body-file clean.md`, 2],
    ["if true; then $C sub; fi && gh issue comment 1 --body-file clean.md", 2],
    ["C=cd; $C sub && gh issue comment 1 --body-file clean.md", 2],
    ["C=cd; command $C sub && gh issue comment 1 --body-file clean.md", 2],
    ["C=cd; builtin $C sub && gh issue comment 1 --body-file clean.md", 2],
    ["X=d; c$X sub && gh issue comment 1 --body-file clean.md", 2],
    ["C=cd; FOO=1 $C sub && gh issue comment 1 --body-file clean.md", 2],
    ["P=pushd; $P sub; gh api graphql -F body=@clean.md", 2],
    ["$(echo cd) sub && gh issue comment 1 --body-file clean.md", 2],
    ['gh issue comment "$N" --body-file clean.md', 0],
    ['gh pr review "$N" --approve --body-file clean.md', 0],
    ['gh issue comment 1 --body-file clean.md --repo "$REPO"', 0],
    ['gh issue comment 1 --title "$T" --body-file clean.md', 0],
    [`C=cd; $C sub && gh issue comment 1 --body-file ${ABS_CLEAN}`, 0],
    ['gh release create "$TAG" --notes-file clean.md', 0],
    ['gh label create "$L" --color fff --description x', 0],
    ['gh api "$URL"', 0],
    ['gh -R "$R" issue comment 1 --body-file clean.md', 0],
    ['gh issue comment 1 -R "$R" --body-file clean.md', 0],
    ['gh issue comment 1 --repo="$R" --body-file clean.md', 0],
    ['gh issue comment 1 --body "$B"', 0],
    ["gh issue comment 1 --body-file clean.md --body x$F", 0],
    ["gh issue comment 1 $'$F' clean.md", 0],
    [
      'gh issue view "$N" --json "$J"; gh issue comment 1 --body-file clean.md',
      0,
    ],
    ['gh api repos/o/r/issues --jq "$Q"', 0],
    ['gh pr review 1 --approve -b "$B"', 0],
    ['echo "$X" && gh issue comment 1 --body-file clean.md', 0],
    ["C=cd; $C sub && gh issue comment 1 --body-file ~/clean.md", 0],
    ["gh issue comment 1 --body-file clean.md; C=cd; $C sub", 0],
    ["git commit -m 'F=--body-file; gh issue comment 1 $F c.md'", 0],
    [
      "command cat <<'EOF'\nC=cd; $C sub && gh issue comment 1 --body-file clean.md\nEOF",
      0,
    ],
    // A command whose number is optional reads a flag in its place, so the
    // word passes only before a written-out body-file flag, which gh keeps
    // as the last; one with no number never passes it.
    ["F=--body-file; gh pr comment $F c.md", 2],
    ["F=--body-file; gh pr comment --repo o/r $F c.md", 2],
    ["F=--body-file; gh -R o/r pr comment $F c.md", 2],
    ["F=--body-file; gh pr edit $F c.md", 2],
    ["F=--body-file; gh pr merge $F c.md", 2],
    ["F=--body-file; gh pr review --approve $F c.md", 2],
    ["F=--body-file; gh pr review --body-file clean.md $F c.md", 2],
    ["F=--notes-file; gh repo edit $F c.md", 2],
    ["F=--body-file; gh pr create $F c.md", 2],
    ["F=--body-file; gh issue create --title t $F c.md", 2],
    ["F=--body-file; gh pr create $F c.md --body-file clean.md", 2],
    ['gh pr comment "$N" -F clean.md', 0],
    ['gh issue close "$N" --comment x', 0],
    // Each message's fix, followed, passes.
    ["gh issue comment 1 --editor-ish x --body-file clean.md", 0],
    ["gh pr comment 5 --body x", 0],
    // In `gh pr review`, `-a` and `-r` take no value, so an `F` after one is
    // a body-file flag; elsewhere `-a` is the assignee's.
    ["gh pr review 1 -aF c.md", 2],
    ["gh pr review 1 -rF c.md", 2],
    ["gh pr review 1 -a -F c.md", 2],
    ["gh pr review 1 -aF clean.md", 0],
    ["gh issue create --title t -aF c.md", 0],
    ["gh pr -R o/r review 1 -aF c.md", 2],
    ["gh pr --repo o/r review 1 -aF c.md", 2],
    ["gh pr --repo=o/r review 1 -aF c.md", 2],
    ["gh -R o/r pr review 1 -aF c.md", 2],
    ['gh issue create --title "pr review" -aF c.md', 0],
  ])(
    "denylist-gh.sh on a word that could expand to a flag or a cd, %s exits %i",
    (command, status) => {
      expect(fromCall(command).status).toBe(status);
    },
  );
  test("denylist-gh.sh names a flag it can't tell, saying to write it out", () => {
    const run = fromCall("F=--body-file; gh issue comment 1 $F c.md");
    expect(run.stderr).toBe(
      "denylist-gh.sh couldn't tell which flag $F is, since the hook doesn't expand shell variables or $(…), so its text wasn't checked for real names: write the flag out in full.\n",
    );
  });
  test("denylist-gh.sh names a cd it can't tell, saying to name the file", () => {
    const run = fromCall(
      "C=cd; $C sub && gh issue comment 1 --body-file clean.md",
    );
    expect(run.stderr).toBe(
      "denylist-gh.sh couldn't tell whether $C runs cd before gh, since the hook doesn't expand shell variables or $(…), so its text wasn't checked for real names: name the file by its absolute path.\n",
    );
  });
  test("denylist-gh.sh names a value after a flag it doesn't know, saying to write it out", () => {
    const run = fromCall(
      'gh issue comment 1 --editor-ish "$X" --body-file clean.md',
    );
    expect(run.stderr).toBe(
      `denylist-gh.sh couldn't tell whether "$X" is --editor-ish's value or a flag, since the hook doesn't know --editor-ish or expand shell variables or $(…), so its text wasn't checked for real names: write "$X" out in full.\n`,
    );
  });
  test("denylist-gh.sh names an optional number it can't tell, saying to write it out", () => {
    const run = fromCall('gh pr comment "$N" --body x');
    expect(run.stderr).toBe(
      `denylist-gh.sh couldn't tell whether "$N" is the number or a flag, since the number is optional in gh pr comment and the hook doesn't expand shell variables or $(…), so its text wasn't checked for real names: write the number out in full.\n`,
    );
  });
  test("denylist-gh.sh names gh repo edit's repository, not a number", () => {
    const run = fromCall('gh repo edit "$R" --description x');
    expect(run.stderr).toContain(
      `couldn't tell whether "$R" is the repository or a flag, since the repository is optional in gh repo edit`,
    );
    expect(run.stderr).toContain("write the repository out in full.");
  });
  test("denylist-gh.sh doesn't call pr review's --comment a flag it doesn't know", () => {
    const run = fromCall("gh pr review 1 --comment $F c.md");
    expect(run.stderr).toContain("couldn't tell which flag $F is");
  });

  // Until #156 the hook read a `gh api` call only when its text held a body
  // word, and never read `gh label`, `gh release` or `gh repo edit`, so a
  // title, a label's name or a release's notes went out unread.
  test.each([
    ["gh api repos/o/r/issues -f title='Zorblax week'", 2],
    ["gh api repos/o/r/issues/1 -X PATCH -f title='Zorblax week'", 2],
    ["gh api repos/o/r/issues -F title='Zorblax week'", 2],
    ["gh api repos/o/r/issues --raw-field title='Zorblax week'", 2],
    ["gh api repos/o/r/labels -f name=Zorblax", 2],
    ["gh api search/issues -f q=Zorblax", 2],
    ["gh label create Zorblax", 2],
    ["gh label edit bug --name Zorblax", 2],
    ["gh label edit bug --description Zorblax", 2],
    ["gh release create v1 --notes Zorblax", 2],
    ["gh release edit v1 --notes Zorblax", 2],
    ["gh release create v1 --notes-file c.md", 2],
    ["gh release create v1 -F c.md", 2],
    ["gh repo edit --description Zorblax", 2],
    // Other forms with the same effect.
    ["gh  label  create Zorblax", 2],
    ["gh\tlabel create Zorblax", 2],
    [`g""h la'bel' create Zorblax`, 2],
    ["bash -c 'gh label create Zorblax'", 2],
    ["gh repo edit --homepage Zorblax", 2],
    [`gh api graphql -f query='query { search(query: "Zorblax") }'`, 2],
    ["gh release edit v1 --notes-file c.md", 2],
    ["gh release create v1 --notes-file=c.md", 2],
    ["gh release create v1 '--notes-file' c.md", 2],
    ["gh release create v1 {--notes-file,} c.md", 2],
    ["gh release create v1 -Fc.md", 2],
    ["gh release create v1 --notes-file ~/c.md", 2],
    ["gh release create v1 --notes-file - <<'EOF'\nZorblax won\nEOF", 2],
    ["command cat clean.md | gh release create v1 --notes-file -", 2],
    ["gh release create v1 --notes-file - < clean.md", 2],
    ["gh release create v1 --notes-file '~/clean.md'", 2],
    ["cd sub && gh release create v1 --notes-file clean.md", 2],
    ["gh release create v1 --notes-file missing.md", 2],
    ...runnerRows("gh release create v1 --notes-file", "c.md"),
    // A flag that ends the command takes its file from xargs or parallel.
    ["echo c.md | xargs gh issue comment 1 --body-file", 2],
    ["echo c.md | xargs gh issue create -F", 2],
    ["echo clean.md | xargs gh release create v1 --notes-file", 2],
    ["echo c.md | parallel gh issue comment 1 --body-file", 2],
    ["gh api repos/o/r/issues/1 --jq .title | grep -F", 0],
    // gh's repo flag can come before the command.
    ["gh -R o/r label create Zorblax", 2],
    ["gh label -R o/r create Zorblax", 2],
    ["gh release --repo o/r create v1 --notes Zorblax", 2],
    ["gh repo -R o/r edit --description Zorblax", 2],
    ["gh issue --repo=o/r comment 1 --body Zorblax", 2],
    ["gh pr -R o/r review 1 --body Zorblax", 2],
    ["gh --repo o/r release create v1 --notes-file c.md", 2],
    ["gh --repo=o/r issue create --title Zorblax", 2],
    ["gh -R o/r api repos/o/r/issues -f title=Zorblax", 2],
    ["gh -R o/r issue list --search Zorblax", 0],
    // Clean, and read only since #156.
    ["gh release create v1 --title 0.1.3 --notes-file clean.md", 0],
    ["gh release create v1 --notes-file=clean.md", 0],
    ["gh release create v1 --notes-file ~/clean.md", 0],
    [
      "gh release create v1 --notes-file - <<'EOF'\nWeek 8 went to form.\nEOF",
      0,
    ],
    [
      "gh api --method POST repos/o/r/issues/1/sub_issues -F sub_issue_id=123",
      0,
    ],
    ["gh api repos/o/r/issues/1 --jq .id", 0],
    [
      "gh api -H 'Cache-Control: no-cache' repos/o/r/issues/1 --jq .issue_dependencies_summary.blocked_by",
      0,
    ],
    ["gh label create bug --color ff0000", 0],
    // Text the shell doesn't run, and commands the hook doesn't read.
    ["echo 'gh release create v1 --notes-file nothere.md'", 0],
    ["echo 'xargs gh issue comment 1 --body-file'", 0],
    [
      "cat > s.sh <<'EOF'\ngh release create v1 --notes-file nothere.md\nxargs gh label create --notes-file\nEOF",
      0,
    ],
    ['git commit -m "denylist-gh.sh reads gh label create"', 0],
    ["gh label list --search Zorblax", 0],
    ["gh release view v1", 0],
  ])(
    "denylist-gh.sh on a label, release or api call, %s exits %i",
    (command, status) => {
      expect(fromCall(command).status).toBe(status);
    },
  );

  // In #92 a 138-line test append went through `cat >> test/… <<'EOF'`,
  // carrying a garbled line.
  test.each([
    ["cat >> test/rerun.test.ts <<'EOF'\nx\nEOF", 2],
    ["printf x > src/cli.ts", 2],
    [`printf x > "${ROOT}/test/a.ts"`, 2],
    ["echo x | tee -a test/a.ts", 2],
    ["npx vitest run test/rerun.test.ts 2>&1 | tail -5", 0],
    ["npm run -s outline -- src/cli.ts > /tmp/outline.txt", 0],
    ["cat src/cli.ts >> scratch/out.txt", 0],
    // A `;` or `|` outside quotes ends the in-place edit's command (#189).
    ["npx vitest run test/a.test.ts; sed -i '' 's/a/b/' scripts/x.ts", 0],
    ["sed -i '' 's/a/b/' scripts/x.ts; cat test/a.test.ts", 0],
    ["git grep -n foo test/ | head -3; sed -i '' 's/a/b/' scripts/x.ts", 0],
    ["npx vitest run test/a.test.ts && sed -i '' 's/a/b/' scripts/x.ts", 0],
    ["sed -i '' 's/$/;/' scripts/x.ts; cat test/a.test.ts", 0],
    ["cat test/a.test.ts | sed -i '' 's/a/b/' scripts/x.ts", 0],
    ["cat scripts/x.ts; sed -i '' 's/a/b/' test/a.test.ts", 2],
    ["cat scripts/x.ts | sed -i '' 's/a/b/' test/a.test.ts", 2],
    ["sed -i '' 's/a/b/' src/x.ts; echo done", 2],
    ["sed -i '' 's/a/b/' scripts/x.ts\nsed -i '' 's/a/b/' test/a.test.ts", 2],
    // A quoted `;`, `|` or `&&` is the sed or perl script's, not a split.
    ["sed -i '' 's/a/b/;s/c/d/' test/a.test.ts", 2],
    [`sed -i '' "s/a/b/;s/c/d/" test/a.test.ts`, 2],
    ["sed -i '' 's/a|b/c/' test/a.test.ts", 2],
    ["sed -i '' 's/a && b/c/' test/a.test.ts", 2],
    [`sed -i '' "s/\\";/x/" test/a.test.ts`, 2],
    ["perl -pi -e 's/a/b/; s/c/d/' test/a.test.ts", 2],
    ["find test/ -name '*.ts' -exec sed -i '' 's/a/b/' {} \\;", 2],
    // An edit whose files come from outside its own command reads the whole
    // call, as before #189.
    [`for f in test/*.ts; do sed -i '' 's/a/b/' "$f"; done`, 2],
    [`ls test/*.ts | while read f; do sed -i '' 's/a/b/' "$f"; done`, 2],
    ["git ls-files test/ | xargs sed -i '' 's/a/b/'", 2],
    ["sed -i '' 's/a/b/' $(git ls-files test/; echo)", 2],
    ["cd test/; sed -i '' 's/a/b/' a.test.ts", 2],
    ["cd test && sed -i '' 's/a/b/' a.test.ts", 2],
    ["pushd test/; sed -i '' 's/a/b/' a.test.ts", 2],
    ["(cd ./test; sed -i '' 's/a/b/' a.test.ts)", 2],
    ["sed -i '' 's/a/b/' `git grep -l foo | grep test/`", 2],
    ["sed -i '' 's/a/b/' `printf x; echo test/a.ts`", 2],
    ["git ls-files | grep test/ | parallel sed -i '' 's/a/b/' {}", 2],
    [`f=test/a.test.ts; sed -i '' 's/a/b/' "$f"`, 2],
    // What runs the edit doesn't hide it. A find from a folder named without
    // its slash goes through at HEAD, put on Watch in #196.
    ...runnerRows("sed -i '' 's/a/b/'", "test/a.test.ts", [
      "find test -name a.test.ts -exec sed -i '' 's/a/b/' {} \\;",
    ]),
    ["env LC_ALL=C sed -i '' 's/a/b/' test/a.test.ts", 2],
    ["LC_ALL=C sed -i '' 's/a/b/' test/a.test.ts", 2],
    ["timeout 5 sed -i '' 's/a/b/' src/x.ts", 2],
    ["nice sed -i '' 's/a/b/' src/x.ts", 2],
    ["npx sed -i '' 's/a/b/' src/x.ts", 2],
    // Text that only looks like a file from elsewhere keeps the split.
    [`sed -i '' "s/a$/b/" scripts/x.ts; cat test/a.test.ts`, 0],
    ["sed -i '' 's/xargs/b/' scripts/x.ts; cat test/a.test.ts", 0],
    [`sed -i '' 's/a/b/' "$HOME/x" && cat test/a.test.ts`, 0],
  ])("edit-with-edit.sh on %s exits %i", (command, status) => {
    expect(runHook("edit-with-edit.sh", command).status).toBe(status);
  });

  // A commit message here is one long line: in #100's retro, `git log
  // --oneline -3` printed about 3k.
  test.each([
    ["git log --oneline -3", 2],
    ["git log --oneline --stat -- CHANGELOG.md", 2],
    ["git -C . log --oneline", 2],
    ["git log --format='%h %<(100,trunc)%s' -3", 0],
    ["git log -1 261c76f", 0],
  ])("git-log-subjects.sh on %s exits %i", (command, status) => {
    expect(runHook("git-log-subjects.sh", command).status).toBe(status);
  });

  // A module-map row and a CHANGELOG bullet are one long line each: in #110's
  // retro a module-map grep cost 6.2k and a CHANGELOG sed 3.3k.
  test.each([
    ["grep -n -i handle docs/agents/module-map.md", 2],
    ["sed -n '1,30p' CHANGELOG.md", 2],
    ["cat CHANGELOG.md", 2],
    [
      "grep -n -o '.\\{0,120\\}checkLeague.\\{0,120\\}' docs/agents/module-map.md",
      0,
    ],
    ["grep -n '^##' CHANGELOG.md", 0],
    ["grep -n espn docs/agents/module-map.md | cut -c1-200", 0],
    // In #214, a basic-regex alternation's `\|` hid the file name (5k).
    ["grep -n -i 'valid\\|claim' docs/agents/module-map.md | head -30", 2],
    ["grep -n 'valid\\|claim' docs/agents/module-map.md | cut -c1-200", 0],
    ["grep -rn handle src", 0],
    [
      "awk -v t='checkLeague' '{i=index($0,t); if(i) print NR\": \"substr($0,(i>150?i-150:1),300)}' docs/agents/module-map.md",
      0,
    ],
  ])("long-line-docs.sh on %s exits %i", (command, status) => {
    expect(runHook("long-line-docs.sh", command).status).toBe(status);
  });

  // In #123's retro, the -o window it suggested failed three times in ugrep.
  test("long-line-docs.sh suggests a window ugrep can't refuse", () => {
    const { stderr } = runHook(
      "long-line-docs.sh",
      "grep -n -i handle docs/agents/module-map.md",
    );
    expect(stderr).toContain("awk -v t='<term>'");
    expect(stderr).not.toContain("grep -o");
  });

  // In #57(b)'s retro, editing a CHANGELOG bullet needed its whole line.
  test("long-line-docs.sh says how to read one whole line to edit it", () => {
    const { stderr } = runHook("long-line-docs.sh", "sed -n 9p CHANGELOG.md");
    expect(stderr).toContain(
      "To edit a row or bullet, read its whole line with the Read tool, `offset` at its line number and `limit` 1.",
    );
  });

  // In #100 and #102 the standards review's one hard finding was a validator
  // change with no plain-prose entries.
  test("plain-prose-reminder.sh speaks once a session, on a claim-shape file", () => {
    const session = `once-${basename(TMP)}`;
    const edit = (...path: string[]) =>
      spawnSync(join(ROOT, ".claude", "hooks", "plain-prose-reminder.sh"), {
        input: JSON.stringify({
          tool_name: "Edit",
          session_id: session,
          tool_input: { file_path: join(ROOT, ...path) },
        }),
        encoding: "utf8",
      }).status;
    expect(edit("src", "validator", "judge.ts")).toBe(0);
    expect(edit("src", "validator", "claims-team.ts")).toBe(2);
    expect(edit("src", "validator", "extract.ts")).toBe(0);
  });

  // In #127 the claims diff came in, read only from ticket-workflow.md.
  test("plain-prose-reminder.sh points to the claims diff", () => {
    const run = spawnSync(
      join(ROOT, ".claude", "hooks", "plain-prose-reminder.sh"),
      {
        input: JSON.stringify({
          tool_name: "Edit",
          session_id: `claims-diff-${basename(TMP)}`,
          tool_input: {
            file_path: join(ROOT, "src", "validator", "extract.ts"),
          },
        }),
        encoding: "utf8",
      },
    );
    expect(run.stderr).toContain("npm run -s claims:diff");
    expect(run.stderr).toContain(
      "A change only to how the words inside a tag are read needs no plain-prose sentence when the claims diff shows no change: say so in the commit.",
    );
  });

  // In #127 an `echo =====` between two commands stopped the run: zsh reads
  // a word starting with `=` as a command's path.
  test.each([
    ["git status; echo =====; git log -1", 2],
    ["echo ===", 2],
    ["echo '====='; git status", 0],
    ["echo ---; git status", 0],
    ["node -e 'a === b'", 0],
  ])("echo-equals.sh on %s exits %i", (command, status) => {
    expect(runHook("echo-equals.sh", command).status).toBe(status);
  });

  test("denylist-gh.sh lets everything through without a denylist", () => {
    const run = runHook(
      "denylist-gh.sh",
      "gh issue comment 96 --body 'Zorblax won'",
      join(TMP, "absent.txt"),
    );
    expect(run.status).toBe(0);
  });
});

describe("the commit checks (.husky)", () => {
  /** A hook's denylist line, calling the check by its path in this repo. */
  function denylistLine(hook: string): string {
    const lines = readFileSync(join(ROOT, ".husky", hook), "utf8").split("\n");
    const line = lines.find((l) => l.includes("denylist-check.ts")) ?? "";
    return line.replace("scripts/", `${ROOT}/scripts/`);
  }

  const env = gitFreeEnv;

  /** A scratch repo holding `a.md`, staged; `git` runs in it. */
  function scratchRepo(file: string) {
    const repo = mkdtempSync(join(tmpdir(), "lazy-pundit-commit-"));
    const git = (...args: string[]) =>
      spawnSync("git", args, { cwd: repo, env, encoding: "utf8" });
    git("init", "-q");
    writeFileSync(join(repo, "a.md"), file);
    git("add", "a.md");
    return { repo, git };
  }

  /** A hook's denylist line run as git runs it, through `sh -e`, in `repo`. */
  function runLine(repo: string, hook: string, ...args: string[]) {
    return spawnSync("sh", ["-ec", denylistLine(hook), "hook", ...args], {
      cwd: repo,
      env: { ...env, DENYLIST },
      encoding: "utf8",
    });
  }

  /** Runs each hook's denylist line on a commit of `file` with `message`. */
  function commit(message: string, file: string) {
    const { repo } = scratchRepo(file);
    writeFileSync(join(repo, "msg.txt"), message);
    return {
      pre: runLine(repo, "pre-commit").status,
      msg: runLine(repo, "commit-msg", "msg.txt").status,
    };
  }

  test.each([
    ["a clean commit", "Week 8", "Quix-week notes\n", { pre: 0, msg: 0 }],
    ["a name in the diff", "Week 8", "Zorblax won\n", { pre: 1, msg: 0 }],
    ["a name in the message", "Zorblax won", "notes\n", { pre: 0, msg: 1 }],
  ])("%s", (_, message, file, expected) => {
    expect(commit(message, file)).toEqual(expected);
  });

  test("the pre-commit line fails when git diff does", () => {
    const { repo, git } = scratchRepo("Zorblax won\n");
    const sha = git("rev-parse", ":a.md").stdout.trim();
    rmSync(join(repo, ".git", "objects", sha.slice(0, 2), sha.slice(2)));
    rmSync(join(repo, "a.md"));
    expect(git("diff", "--cached").status).not.toBe(0);
    const pre = runLine(repo, "pre-commit");
    expect(pre.status).not.toBe(0);
    expect(pre.stderr).toContain("so the staged diff went unchecked");
  });
});

// In #177 an Edit anchored on a function's first line slid a new helper
// under that function's doc comment, and only the pre-commit suite said so.
describe("stacked-doc-comments.sh", () => {
  /** A file with a doc-commented function, as it stands before the Edit. */
  const DOCUMENTED = [
    'import { x } from "./x.ts";',
    "",
    "/** Adds one. */",
    "export function inc(n: number) {",
    "  return n + 1;",
    "}",
    "",
  ].join("\n");

  /**
   * The ticket's repro: an Edit with `old_string` the documented function's
   * first line and `new_string` a new doc-commented function before it.
   */
  function editAbove(text: string, line: string, name: string): string {
    return text.replace(
      line,
      `/** Doubles. */\nexport function ${name}(n: number) {\n  return n * 2;\n}\n${line}`,
    );
  }

  /** A project folder holding `text` at `path`, as CLAUDE_PROJECT_DIR. */
  function project(path: string, text: string): string {
    const dir = mkdtempSync(join(tmpdir(), "lazy-pundit-stacked-"));
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
    return dir;
  }

  /** Runs the hook as the harness does after `tool` changed `path`. */
  function afterEdit(dir: string, path: string, tool = "Edit") {
    return spawnSync(
      join(ROOT, ".claude", "hooks", "stacked-doc-comments.sh"),
      {
        input: JSON.stringify({
          tool_name: tool,
          tool_input: { file_path: join(dir, path) },
        }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
        encoding: "utf8",
      },
    );
  }

  const MESSAGE =
    ": a doc comment opens straight after another closes, so the earlier one now sits on the wrong declaration. Move it back onto its own declaration (test/doc-comments.test.ts).";

  test.each([["Edit"], ["Write"]])(
    "names the stacked line after %s",
    (tool) => {
      const text = editAbove(DOCUMENTED, "export function inc", "double");
      const run = afterEdit(project("src/x.ts", text), "src/x.ts", tool);
      expect([run.status, run.stdout, run.stderr]).toEqual([
        2,
        "",
        `src/x.ts:4${MESSAGE}\n`,
      ]);
    },
  );

  test("names both pairs in one file", () => {
    const twice = `${DOCUMENTED}\n/** Halves. */\nexport function half(n: number) {\n  return n / 2;\n}\n`;
    const text = editAbove(
      editAbove(twice, "export function inc", "double"),
      "export function half",
      "quarter",
    );
    const path = "test/support/x.ts";
    const run = afterEdit(project(path, text), path);
    expect([run.status, run.stderr]).toEqual([
      2,
      `${path}:4${MESSAGE}\n${path}:13${MESSAGE}\n`,
    ]);
  });

  test.each([
    ["a clean file under src/", "src/x.ts", DOCUMENTED],
    [
      "a stacked pair under docs/",
      "docs/x.ts",
      editAbove(DOCUMENTED, "export function inc", "double"),
    ],
    [
      "a stacked pair in a .md file under scripts/",
      "scripts/x.md",
      editAbove(DOCUMENTED, "export function inc", "double"),
    ],
    [
      "a blank line between the two comments",
      "scripts/x.ts",
      DOCUMENTED.replace("/** Adds one. */", "/** Inc. */\n\n/** Adds one. */"),
    ],
  ])("%s exits 0 with no output", (_, path, text) => {
    const run = afterEdit(project(path, text), path);
    expect([run.status, run.stdout, run.stderr]).toEqual([0, "", ""]);
  });
});
