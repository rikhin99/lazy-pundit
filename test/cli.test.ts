import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, test } from "vitest";
import {
  check,
  draft,
  handIn,
  publish,
  renderStatsTable,
  statsTable,
} from "../src/index.ts";
import { SLEEPER_API } from "../src/sleeper/api.ts";
import { draftedWeek8 } from "./support/revision.ts";
import {
  draftAndProse,
  FEAR_THE_TURTLE_ID,
  FIXTURES,
  fearTheTurtle,
  frontMatter,
  newerSnapshot,
  patchingTransport,
  plainReply,
  preseasonReplay,
  rankingsDir,
  statCorrection,
  teamNamed,
  teamSection,
  WEEKS,
  week8Frozen,
  withFrontMatter,
  withOutputMissing,
  writeSettings,
} from "./support/workspace.ts";

const CLI = join(import.meta.dirname, "..", "src", "cli.ts");

/** A clean week-8 draft's problems list: the correction-timing reminder alone. */
const REMINDER_ONLY =
  "Problems: 0 hard, 1 soft\n  · League: correction timing: Scored. Corrections may land through Thursday\n";

test("the CLI imports only the library, the arg parser and the prompt", async () => {
  const text = await readFile(CLI, "utf8");
  const imports = [...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  expect(imports.sort()).toEqual([
    "./index.ts",
    // The prompt's core, for the masked prompt that shows only a count.
    "@clack/core",
    "@clack/prompts",
    "@commander-js/extra-typings",
    "node:path",
    "node:readline/promises",
    // styleText, for that prompt's frame.
    "node:util",
  ]);
});

test("init with no terminal says so, fails and writes nothing", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lazy-pundit-cli-"));
  const home = await mkdtemp(join(tmpdir(), "lazy-pundit-home-"));

  const { code, stderr } = await cli(cwd, ["init"], "", home);

  expect(code).toBe(1);
  expect(stderr).toMatch(/run it in a terminal/);
  expect(await readdir(home)).toEqual([]);
});

test("setup with a step asks questions, so it refuses to run outside a terminal", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lazy-pundit-cli-"));
  const home = await mkdtemp(join(tmpdir(), "lazy-pundit-home-"));

  const key = await cli(cwd, ["setup", "key"], "", home);

  expect(key.code).toBe(1);
  expect(key.stderr).toMatch(/setup key asks questions.*terminal/);
  expect(await readdir(home)).toEqual([]);
});

test("setup espn in a Sleeper league's workspace is refused before its terminal check", async () => {
  const { dir } = await fearTheTurtle(8);

  const espn = await cli(dir, ["setup", "espn"]);

  expect(espn.code).toBe(1);
  expect(espn.stderr).toMatch(
    /^This workspace's league is on Sleeper, which needs no ESPN cookie/,
  );
  expect(espn.stderr).not.toMatch(/terminal/);
});

test("setup's checklist says when lore has no entries yet", async () => {
  const { dir } = await fearTheTurtle(8);
  const path = join(dir, "workspace.md");
  const text = await readFile(path, "utf8");
  await writeFile(
    path,
    text.replace("---\n\n", "setup:\n  lore: done\n---\n\n"),
  );
  await writeFile(
    join(dir, "lore.md"),
    "---\nlore: 1\n---\n\n## League\ntype: friends\n\n## {team=sleeper:1}\nnicknames: Gus Bus\n",
  );

  const { code, stdout } = await cli(dir, ["setup"]);

  expect(code).toBe(0);
  expect(stdout).toContain("\n✓ lore: done, no entries yet\n");
});

test("setup method on an indented workspace.md refuses it in one line before asking anything; setup key still gets to its terminal check", async () => {
  const { dir } = await fearTheTurtle(8);
  const path = join(dir, "workspace.md");
  const indented = withFrontMatter(await readFile(path, "utf8"), (lines) =>
    lines.map((line) => `  ${line}`),
  );
  await writeFile(path, indented);

  const method = await cli(dir, ["setup", "method"]);
  const key = await cli(dir, ["setup", "key"]);

  expect(method.code).toBe(1);
  expect(method.stdout).toBe("");
  expect(method.stderr).toBe(
    "workspace.md: put each front-matter key at the start of its line, with no indent and no braces around the keys\n",
  );
  expect(key.stderr).toMatch(/setup key asks questions.*terminal/);
  expect(await readFile(path, "utf8")).toBe(indented);
});

test("outside a workspace, publish prints the library's message and fails", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lazy-pundit-cli-"));

  const { code, stderr } = await cli(cwd, ["publish"]);

  expect(code).toBe(1);
  expect(stderr).toMatch(/No workspace\.md in .* or any folder above it/);
});

/** The only variables the CLI under test sees from the developer's shell. */
const INHERITED = ["PATH", "TMPDIR", "NODE_OPTIONS"];

/**
 * Runs the CLI in `cwd`, writes `input` and closes stdin, as a script or a
 * pundit at the prompt would. The clipboard is off so nothing is copied, and
 * HOME and the XDG folders are `home` (a fresh temp folder by default), so
 * the real home directory is never read. The environment starts from
 * `INHERITED` alone, so no key or setting in the developer's shell leaks in.
 */
async function cli(
  cwd: string,
  args: string[],
  input = "",
  home?: string,
  over: NodeJS.ProcessEnv = {},
) {
  const env = await cliEnv(home, over);
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve) => {
      const child = spawn(process.execPath, [CLI, ...args], { cwd, env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => {
        stdout += d;
      });
      child.stderr.on("data", (d) => {
        stderr += d;
      });
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input);
    },
  );
}

/**
 * `publish`'s note when `cliEnv`'s CHROME names nothing to run, with its temp
 * home shown as `<home>`, as `homeShown` shows it.
 */
const NO_CHROME_NOTE =
  "CHROME names <home>/no-chrome, where there's no program to run, so no style images were made. Set CHROME to Chrome's binary, or unset it to look in the usual places; until then, open each style page in a browser and screenshot it.";

/** The CLI's output with `cliEnv`'s CHROME's temp home shown as `<home>`. */
function homeShown(output: string): string {
  return output.replace(
    /CHROME names \S+\/no-chrome,/g,
    "CHROME names <home>/no-chrome,",
  );
}

/** The CLI's environment, as `cli` describes it. */
async function cliEnv(
  home?: string,
  over: NodeJS.ProcessEnv = {},
): Promise<NodeJS.ProcessEnv> {
  const h = home ?? (await mkdtemp(join(tmpdir(), "lazy-pundit-home-")));
  return {
    ...Object.fromEntries(
      INHERITED.filter((k) => process.env[k]).map((k) => [k, process.env[k]]),
    ),
    LAZY_PUNDIT_CLIPBOARD: "off",
    // No Chrome there, so publish makes no style images and says so.
    CHROME: join(h, "no-chrome"),
    LAZY_PUNDIT_REPLAY: join(FIXTURES, WEEKS["8"] as string),
    HOME: h,
    XDG_CONFIG_HOME: join(h, ".config"),
    XDG_CACHE_HOME: join(h, ".cache"),
    ...over,
  };
}

/** A temp home whose config.yaml lists `workspaces` by slug. */
async function homeListing(workspaces: Record<string, string>) {
  const home = await mkdtemp(join(tmpdir(), "lazy-pundit-home-"));
  await mkdir(join(home, ".config", "lazy-pundit"), { recursive: true });
  const lines = Object.entries(workspaces).map(([s, d]) => `  ${s}: ${d}\n`);
  await writeFile(
    join(home, ".config", "lazy-pundit", "config.yaml"),
    `format: 1\nworkspaces:\n${lines.join("")}`,
  );
  return home;
}

test("check finds the workspace from a folder inside it", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const inside = rankingsDir(dir);

  const { code, stdout } = await cli(inside, ["check"]);

  expect(code).toBe(0);
  expect(stdout).toContain(REMINDER_ONLY);
});

test("stats prints the demand-test summary to paste, with no replay to fetch from", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  await publish(dir, deps);

  const { code, stdout } = await cli(dir, ["stats"], "", undefined, {
    LAZY_PUNDIT_REPLAY: join(tmpdir(), "lazy-pundit-no-replay"),
  });

  expect(code).toBe(0);
  expect(stdout).toBe(
    [
      "Lazy Pundit demand-test summary: 1 published ranking week",
      "2025 week 8: 0 min to publish · no teams moved · stat lines · 0 hard and 0 soft blurb problems",
      "Median: 0 min to publish · no teams moved · LLM used in 0 of 1 week · 0 hard and 0 soft blurb problems",
      "",
    ].join("\n"),
  );
});

test("draft --include-in-progress before any week is scored exits 1 with the refusal and writes no draft", async () => {
  const { dir } = await fearTheTurtle(1);

  const { code, stdout, stderr } = await cli(
    dir,
    ["draft", "--include-in-progress"],
    "",
    undefined,
    { LAZY_PUNDIT_REPLAY: await preseasonReplay() },
  );

  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  expect(stderr).toBe(
    "A preseason draft takes no in-progress week, so --include-in-progress can't be used until week 1 is scored.\n",
  );
  expect(existsSync(rankingsDir(dir))).toBe(false);
});

test("draft before any week is scored points to the teams' stats, not a starting order", async () => {
  const { dir } = await fearTheTurtle(1);

  const { code, stdout } = await cli(dir, ["draft"], "", undefined, {
    LAZY_PUNDIT_REPLAY: await preseasonReplay(),
  });

  expect(code).toBe(0);
  expect(stdout.split("\n")[1]).toBe("See the teams' stats: lazy-pundit table");
});

test("prompt prints the first-draft instructions and prompt and exits 0; with no draft it fails", async () => {
  const empty = await fearTheTurtle(8);
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);

  const printed = await cli(dir, ["prompt"]);
  const none = await cli(empty.dir, ["prompt"]);

  expect(printed.code).toBe(0);
  expect(printed.stdout).toMatch(
    /^You write the blurbs for a fantasy football league/,
  );
  expect(printed.stdout).toContain("### Hail Mary Hustle (team id sleeper:9)");
  expect(none.code).toBe(1);
  expect(none.stderr.trim()).toMatch(
    /^No draft in .*; run `lazy-pundit draft` first$/,
  );
});

test("draft --from writes a passing reply and exits 0; a reply that doesn't parse fails and writes nothing", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  await writeFile(
    join(dir, "good.md"),
    "## {team=sleeper:9}\nThe Hustle, still hustling.\n",
  );
  await writeFile(join(dir, "bad.md"), "## {team=sleeper:99}\nA blurb.\n");

  const bad = await cli(dir, ["draft", "--from", "bad.md"]);
  const afterBad = await readFile(path, "utf8");
  const good = await cli(dir, ["draft", "--from", "good.md"]);

  expect(bad.code).toBe(1);
  expect(bad.stderr.trim()).toBe(
    "bad.md can't be handed in, so nothing was written:\nline 1: no team sleeper:99 in week-08.md",
  );
  expect(good.code).toBe(0);
  expect(good.stdout.split("\n")[0]).toBe(
    `Handed in 1 section to ${relative(dir, path)}.`,
  );
  expect(await readFile(path, "utf8")).not.toBe(afterBad);
  expect(await readFile(path, "utf8")).toContain(
    "{team=sleeper:9}\nThe Hustle, still hustling.\n",
  );
});

test("draft --from with a failing section prints the retry prompt and fails; --keep writes it and exits 0", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const before = await readFile(path, "utf8");
  await writeFile(
    join(dir, "reply.md"),
    "## {team=sleeper:9}\nThe Hustle are [12-0]{ev=record}.\n",
  );

  const failed = await cli(dir, ["draft", "--from", "reply.md"]);
  const afterFailed = await readFile(path, "utf8");
  const kept = await cli(dir, ["draft", "--from", "reply.md", "--keep"]);

  expect(failed.code).toBe(1);
  expect(failed.stderr.trim()).toBe(
    "✗ 1 section failed the LLM gate, so it wasn't written: Hail Mary Hustle's blurb. Hand in the sections the prompt above asks for; after two retries, hand them in with --keep to write each one's best attempt.",
  );
  expect(failed.stdout).not.toContain("Handed in");
  expect(failed.stdout).toContain(
    "\nThe rules, evidence and reply format are as in the prompt you were given, which `lazy-pundit prompt` prints again.\n\n## Sections to rewrite\nYour draft's other sections passed the check.",
  );
  expect(failed.stdout).not.toContain("## League-wide items");
  expect(failed.stdout).toContain(
    '### Hail Mary Hustle (team id sleeper:9), section {team=sleeper:9}\nYou wrote:\nThe Hustle are [12-0]{ev=record}.\nThe check found:\n- "12-0" (cites record): wrong, record is 1-7',
  );
  expect(afterFailed).toBe(before);
  expect(kept.code).toBe(0);
  expect(kept.stdout).toContain(
    '✗ line 58 Hail Mary Hustle: "12-0" wrong, gate failure: record is 1-7\n',
  );
  expect(kept.stdout.split("\n")[0]).toBe(
    `Handed in 1 section to ${relative(dir, path)}.`,
  );
  expect(await readFile(path, "utf8")).toContain(
    "{team=sleeper:9}\nThe Hustle are [12-0]{ev=record}.\n",
  );
});

test("draft --keep or --force without --from is refused", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);

  const keep = await cli(dir, ["draft", "--keep"]);
  const force = await cli(dir, ["draft", "--force"]);

  for (const run of [keep, force]) {
    expect(run.code).toBe(1);
    expect(run.stderr.trim()).toBe(
      "--keep and --force are for handing in an assistant's reply, so they go with --from <file>.",
    );
  }
});

test("draft --from with --include-in-progress is refused, writing nothing", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const before = await readFile(path, "utf8");
  await writeFile(join(dir, "good.md"), "## {team=sleeper:9}\nA blurb.\n");

  const { code, stderr } = await cli(dir, [
    "draft",
    "--from",
    "good.md",
    "--include-in-progress",
  ]);

  expect(code).toBe(1);
  expect(stderr.trim()).toBe(
    "--include-in-progress is for a new draft, and --from hands in to the latest one, so use one or the other.",
  );
  expect(await readFile(path, "utf8")).toBe(before);
});

test("revise with no key, or a target no team matches, prints the refusal, fails and writes nothing", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const before = await readFile(path, "utf8");

  const noKey = await cli(dir, ["revise", "Bench Mob", "make it meaner"]);
  const noTeam = await cli(dir, ["revise", "Bench Mobb", "x"], "", undefined, {
    ANTHROPIC_API_KEY: "sk-ant-api03-test-key",
  });

  expect(noKey.code).toBe(1);
  expect(noKey.stderr.trim()).toMatch(
    /^No Anthropic key, so revise can't run: set ANTHROPIC_API_KEY, or add anthropic_api_key to .*credentials\.yaml\. Or have an assistant revise the blurb: run this again with --prompt, then lazy-pundit revise <team> --from <its reply file>\.$/,
  );
  expect(noTeam.code).toBe(1);
  expect(noTeam.stderr.trim()).toBe(
    'No team in week-08.md matches "Bench Mobb": use a team\'s name, a nickname or its place, 1 to 12.',
  );
  expect(await readFile(path, "utf8")).toBe(before);
});

/** A temp home whose spend.yaml has this month at the $5 cap, so no LLM call is made. */
async function homeAtCap(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "lazy-pundit-home-"));
  await mkdir(join(home, ".config", "lazy-pundit"), { recursive: true });
  // The CLI's clock is the real one, so this month is at the $5 cap.
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  await writeFile(
    join(home, ".config", "lazy-pundit", "spend.yaml"),
    `format: 1\nmonths:\n  ${month}: 5\n`,
  );
  return home;
}

test("revise at the spend cap prints the stop with its fix on a line of its own, fails and writes nothing", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const before = await readFile(path, "utf8");
  const home = await homeAtCap();

  const { code, stdout } = await cli(dir, ["revise", "1", "x"], "", home, {
    ANTHROPIC_API_KEY: "sk-ant-api03-test-key",
  });

  expect(code).toBe(1);
  expect(stdout).toMatch(
    /^The next LLM call could cost up to \$\d+\.\d\d, and \$5\.00 of this month's \$5\.00 spend cap is spent, so it wasn't made: raise the cap with lazy-pundit setup cap, or wait for next month\.\nThe revision stopped, so the draft is unchanged\.\n$/,
  );
  expect(await readFile(path, "utf8")).toBe(before);
});

/** Week 8 drafted, a section handed in so its LLM prose file exists, then week 10 scored. */
async function olderDraft() {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  await writeFile(join(dir, "reply.md"), `## {team=sleeper:9}\nA blurb.\n`);
  await handIn(dir, join(dir, "reply.md"));
  await newerSnapshot(dir, deps);
  return { dir, deps, path };
}

test("prompt, draft --from and every revise path refuse a draft older than the last scored week, writing nothing", async () => {
  const { dir, path } = await olderDraft();
  const before = await draftAndProse(path);
  // At the spend cap, so a provider revise that got past the refusal would
  // stop before any call.
  const home = await homeAtCap();
  const keyed = { ANTHROPIC_API_KEY: "sk-ant-api03-test-key" };

  const runs = [
    await cli(dir, ["prompt"]),
    await cli(dir, ["draft", "--from", "reply.md"]),
    await cli(dir, ["revise", "1", "make it meaner"], "", home, keyed),
    await cli(dir, ["revise", "1", "make it meaner", "--prompt"]),
    await cli(dir, ["revise", "1", "--from", "reply.md", "--yes"]),
  ];

  const refused = {
    code: 1,
    stdout: "",
    stderr:
      "The latest draft is week 8, but week 10 is scored. Run `lazy-pundit draft` for week 10 first.\n",
  };
  expect(runs).toEqual(runs.map(() => refused));
  expect(await draftAndProse(path)).toEqual(before);
});

test("prompt works on a draft newer than the last scored week", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  await newerSnapshot(dir, deps, 7);

  const printed = await cli(dir, ["prompt"]);

  expect(printed.code).toBe(0);
  expect(printed.stdout).toContain("### Hail Mary Hustle (team id sleeper:9)");
});

test("check and publish still work on a draft older than the last scored week", async () => {
  const { dir, deps, path } = await olderDraft();

  const checked = await check(dir);
  const published = await publish(dir, deps);

  expect(checked.path).toBe(path);
  expect(published.week).toBe(8);
});

test("revise --from with no terminal writes nothing without --yes, and writes a passing revision with it", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const before = await readFile(path, "utf8");
  await writeFile(
    join(dir, "reply.md"),
    "## {team=sleeper:9}\nThe Hustle, still hustling.\n",
  );
  const args = ["revise", "Hail Mary Hustle", "--from", "reply.md"];

  const asked = await cli(dir, args);
  const afterAsked = await readFile(path, "utf8");
  const yes = await cli(dir, [...args, "--yes"]);

  expect(asked.code).toBe(1);
  expect(asked.stdout.trim().split("\n").at(-1)).toBe(
    "Not revised: with no terminal to ask in, nothing was written. Add --yes to write it.",
  );
  expect(afterAsked).toBe(before);
  expect(yes.code).toBe(0);
  expect(yes.stdout).toContain(
    "+ The Hustle, still hustling.\nRevised Hail Mary Hustle's blurb in pundits/rikhin/2025/week-08.md.\n",
  );
  expect(await readFile(path, "utf8")).toContain(
    "{team=sleeper:9}\nThe Hustle, still hustling.\n",
  );
});

test("revise --from prints a decline or a failing revision's complaints, fails and writes nothing", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const before = await readFile(path, "utf8");
  await writeFile(
    join(dir, "no.md"),
    "## {declined}\nThe evidence has no yards per catch.\n",
  );
  await writeFile(
    join(dir, "bad.md"),
    "## {team=sleeper:9}\nThe Hustle sit at [2-6]{ev=record}.\n",
  );

  const declined = await cli(dir, ["revise", "1", "--from", "no.md", "-y"]);
  const failed = await cli(dir, [
    ...["revise", "Hail Mary Hustle", "--from", "bad.md", "-y"],
  ]);

  expect(declined.code).toBe(1);
  expect(declined.stdout).toBe(
    "The assistant declined: The evidence has no yards per catch.\nNothing was written.\n",
  );
  expect(failed.code).toBe(1);
  expect(failed.stdout).toBe(
    'The revision failed the check, so it was discarded and the draft is unchanged:\n  - "2-6" (cites record): wrong, record is 1-7\n',
  );
  expect(await readFile(path, "utf8")).toBe(before);
});

test("revise draft --from writes the passing sections, lists the failing one and prints its retry prompt", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  await writeFile(
    join(dir, "reply.md"),
    `${await plainReply({ leaveOut: "sleeper:9" })}\n\n## {team=sleeper:9}\nThe Hustle sit at [2-6]{ev=record}.\n`,
  );

  const turnedDown = await cli(dir, ["revise", "draft", "--from", "reply.md"]);
  const { code, stdout, stderr } = await cli(dir, [
    ...["revise", "draft", "--from", "reply.md", "--yes"],
  ]);

  // Nothing was written, so there's no retry to hand in beside the rest.
  expect(turnedDown.stdout).not.toContain("## Sections to revise again");
  expect(turnedDown.stderr).toBe("");
  expect(code).toBe(1);
  expect(stdout).toContain(
    `Left as it was, failing the check:\n  Hail Mary Hustle's blurb:\n    - "2-6" (cites record): wrong, record is 1-7\nRevised 12 sections in pundits/rikhin/2025/week-08.md.\n`,
  );
  expect(stdout).toContain(
    '\nThe instruction, rules, evidence and reply format are as in the revision prompt you were given; `lazy-pundit revise draft "<instruction>" --prompt` prints them again.\n\n## Sections to revise again\n',
  );
  expect(stdout).not.toContain("## The pundit's instruction");
  expect(stderr).toContain(
    "✗ 1 section failed the LLM gate, so it wasn't written: Hail Mary Hustle's blurb. Revise the sections the prompt above asks for and hand them in with revise draft --from; after two retries, add --keep to write each one's best attempt.\n",
  );
  expect(teamSection(await readFile(path, "utf8"), "sleeper:3")).toBe(
    "Steady as ever this week.",
  );
});

/** Week 8 drafted with no key, Hail Mary Hustle (sleeper:9) named `team c` on the platform. */
async function draftedWithTeamC() {
  const { dir, deps } = await fearTheTurtle(8);
  deps.transport = teamNamed(deps.transport, "hail_mary_hal", "team c");
  await draft(dir, deps);
  return dir;
}

test("a revision prints a lower-case team's name as the platform has it, and the intro's label capitalised", async () => {
  const dir = await draftedWithTeamC();
  await writeFile(join(dir, "team.md"), "## {team=sleeper:9}\nStill going.\n");
  await writeFile(join(dir, "intro.md"), "## {intro}\nA quiet week.\n");

  const team = await cli(dir, ["revise", "team c", "--from", "team.md", "-y"]);
  const intro = await cli(dir, ["revise", "intro", "--from", "intro.md", "-y"]);

  expect(team.code).toBe(0);
  expect(team.stdout).toMatch(/^team c's blurb:\n/);
  expect(intro.code).toBe(0);
  expect(intro.stdout).toMatch(/^The week intro:\n/);
});

test("a whole-draft revision lists a lower-case team's failing blurb by its name as the platform has it", async () => {
  const dir = await draftedWithTeamC();
  await writeFile(
    join(dir, "reply.md"),
    `${await plainReply({ leaveOut: "sleeper:9" })}\n\n## {team=sleeper:9}\nThey sit at [2-6]{ev=record}.\n`,
  );

  const { stdout } = await cli(dir, [
    ...["revise", "draft", "--from", "reply.md", "--yes"],
  ]);

  expect(stdout).toContain(
    "Left as it was, failing the check:\n  team c's blurb:\n",
  );
});

test.each([
  [
    ["1", "x", "--prompt", "--from", "r.md"],
    "--prompt prints the revision prompt and --from hands in the reply, so use one or the other.",
  ],
  [
    ["1", "x", "--prompt", "--yes"],
    "--yes writes a revision, so it can't go with --prompt.",
  ],
  [
    ["1", "x", "--from", "r.md"],
    "--from hands in a revision the assistant already wrote, so it takes no instruction.",
  ],
  [
    ["1", "--prompt"],
    'revise --prompt needs an instruction: revise <team|intro|draft> "<instruction>" --prompt.',
  ],
  [["1"], "error: missing required argument 'instruction'"],
  [
    ["1", "x", "--force"],
    "--keep and --force are for revise draft, so they can't go with one team or the intro.",
  ],
  [
    ["draft", "x", "--keep"],
    "--keep writes an assistant's failing sections, so it goes with revise draft --from <file>.",
  ],
])("revise %j is refused, writing nothing", async (args, refusal) => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const before = await readFile(path, "utf8");

  const { code, stdout, stderr } = await cli(dir, ["revise", ...args]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr.split("\n")[0]).toBe(refusal);
  expect(await readFile(path, "utf8")).toBe(before);
});

test("revise --prompt prints the revision instructions, then the prompt with the instruction last", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);

  const { code, stdout } = await cli(dir, [
    ...["revise", "Hail Mary Hustle", "make it meaner", "--prompt"],
  ]);

  expect(code).toBe(0);
  expect(stdout).toMatch(/^You revise one section of a fantasy football/);
  expect(stdout).toMatch(/\n## The pundit's instruction\nmake it meaner\n$/);
});

test("refresh of a week-0 draft after a method change says the platform's order stays", async () => {
  const { dir } = await fearTheTurtle(1);
  const replay = { LAZY_PUNDIT_REPLAY: await preseasonReplay() };
  expect((await cli(dir, ["draft"], "", undefined, replay)).code).toBe(0);
  await writeSettings(dir, "method: form");

  const { code, stdout } = await cli(dir, ["refresh"], "", undefined, replay);

  expect(code).toBe(0);
  expect(stdout.split("\n")[0]).toBe(
    "The draft now records your settings' power-score method; a week-0 draft keeps the platform's order.",
  );
});

test("publish of a week-0 draft prints the preseason note first, asks nothing, and lists the flag", async () => {
  const { dir } = await fearTheTurtle(1);
  const replay = { LAZY_PUNDIT_REPLAY: await preseasonReplay() };
  expect((await cli(dir, ["draft"], "", undefined, replay)).code).toBe(0);

  const { code, stdout } = await cli(dir, ["publish"], "", undefined, replay);

  expect(code).toBe(0);
  expect(stdout.split("\n").slice(0, 5)).toEqual([
    "Note: week 0 has no starting order, and 12 teams have no blurb: Gus Bus, Wendy's Wire, Bench Mob, Frank's FAAB Fund, Baron Von Trade, Pylon Patrol, Kim Possible Kicks, Red Zone Rascals, Hail Mary Hustle, Tank Brigade, Bye Bye Bea and Snap Judgement.",
    "Problems: 0 hard, 1 soft",
    "  · League: preseason: week 0 has no starting order: the teams are in the platform's order, so order them by gut",
    "Published week 0:",
    `  ${join("pundits", "rikhin", "2025", "week-00.published.md")}`,
  ]);
});

test("--league finds the workspace config.yaml lists, from any folder", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const home = await homeListing({ "fear-the-turtle": dir });

  const { code, stdout } = await cli(
    home,
    ["--league", "fear-the-turtle", "check"],
    "",
    home,
  );

  expect(code).toBe(0);
  expect(stdout).toContain(REMINDER_ONLY);
});

test("status with --league prints the league's status line, with no replay to fetch from", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const home = await homeListing({ "fear-the-turtle": dir });

  const { code, stdout } = await cli(
    home,
    ["--league", "fear-the-turtle", "status"],
    "",
    home,
    { LAZY_PUNDIT_REPLAY: join(tmpdir(), "lazy-pundit-no-replay") },
  );

  expect({ code, stdout }).toEqual({
    code: 0,
    stdout:
      "fear-the-turtle · sleeper · scored week 8 · draft week 8 · stat lines · broadcast · 0 hard, 1 soft · not published · data unchanged\n",
  });
});

test("status --all prints each listed league's line in order from any folder, a gone one's reason, and fails", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const { dir: undrafted } = await fearTheTurtle(8);
  const gone = join(tmpdir(), "lazy-pundit-gone");
  const home = await homeListing({
    "fear-the-turtle": dir,
    gone,
    undrafted,
  });

  const result = await cli(home, ["status", "--all"], "", home, {
    LAZY_PUNDIT_REPLAY: join(tmpdir(), "lazy-pundit-no-replay"),
  });

  expect(result).toEqual({
    code: 1,
    stdout:
      "fear-the-turtle · sleeper · scored week 8 · draft week 8 · stat lines · broadcast · 0 hard, 1 soft · not published · data unchanged\n" +
      "undrafted · sleeper · no snapshot · no draft\n",
    stderr: `✗ gone: No workspace.md in ${gone}\n`,
  });
});

test("draft --all drafts each listed league under its slug, skips one already drafted, and exits 0", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const { dir: fresh } = await fearTheTurtle(8);
  const home = await homeListing({ drafted: dir, fresh });

  const { code, stdout } = await cli(home, ["draft", "--all"], "", home);

  expect(code).toBe(0);
  expect(stdout).toMatch(
    /^drafted: skipped, week-08\.md already exists, so it was left as it is\n\nfresh:\nDrafted week 8: /,
  );
});

test("draft --all gives a gone league only its failure line, with no heading left on stdout", async () => {
  const gone = join(tmpdir(), "lazy-pundit-gone");
  const { dir: fresh } = await fearTheTurtle(8);
  const home = await homeListing({ gone, fresh });

  const { code, stdout, stderr } = await cli(
    home,
    ["draft", "--all"],
    "",
    home,
  );

  expect(code).toBe(1);
  // The no-key fallback warning of the league after it follows on stderr.
  expect(stderr).toMatch(
    new RegExp(`^✗ gone: No workspace\\.md in ${gone}\\n! No Anthropic key`),
  );
  expect(stdout).toMatch(/^fresh:\nDrafted week 8: /);
});

test("--all with --league is refused before any league runs", async () => {
  const { dir } = await fearTheTurtle(8);
  const home = await homeListing({ "fear-the-turtle": dir });

  for (const args of [
    ["--league", "fear-the-turtle", "draft", "--all"],
    ["check", "--all", "--league", "fear-the-turtle"],
    ["--league", "fear-the-turtle", "publish", "--all", "--yes"],
  ]) {
    const result = await cli(home, args, "", home);

    expect(result).toEqual({
      code: 1,
      stdout: "",
      stderr:
        "--all and --league each choose the leagues to act on, so use one or the other.\n",
    });
  }
  expect(existsSync(rankingsDir(dir))).toBe(false);
});

test("draft --all --from is refused before any league runs", async () => {
  const { dir } = await fearTheTurtle(8);
  const home = await homeListing({ "fear-the-turtle": dir });

  const result = await cli(
    home,
    ["draft", "--all", "--from", "reply.md"],
    "",
    home,
  );

  expect(result).toEqual({
    code: 1,
    stdout: "",
    stderr:
      "--from hands one assistant's reply in to one league's draft, so it can't go with --all.\n",
  });
  expect(existsSync(rankingsDir(dir))).toBe(false);
});

test("--all with no league listed says so and points at init", async () => {
  const home = await mkdtemp(join(tmpdir(), "lazy-pundit-home-"));

  const result = await cli(home, ["refresh", "--all"], "", home);

  expect(result).toEqual({
    code: 1,
    stdout: "",
    stderr: `${join(home, ".config", "lazy-pundit", "config.yaml")} lists no league workspaces yet. Set one up with lazy-pundit init.\n`,
  });
});

test("doctor prints each check, a fix under each problem, and fails on a broken workspace", async () => {
  const { dir } = await fearTheTurtle(8);
  await writeFile(join(dir, "workspace.md"), "no front matter\n");
  const gone = join(tmpdir(), "lazy-pundit-gone");
  const home = await homeListing({
    "fear-the-turtle": dir,
    "hot-takery": gone,
  });

  const { code, stdout } = await cli(home, ["doctor"], "", home);

  expect(code).toBe(1);
  const [first, second] = stdout.split("\n");
  expect(first).toBe(`lazy-pundit ${await versionInPackageJson()}`);
  expect(second).toMatch(/^✓ Node: v/);
  expect(stdout).toContain(
    `· workspace hot-takery: ${gone} is gone, so it was dropped from config.yaml.`,
  );
  expect(stdout).toMatch(
    /✗ workspace fear-the-turtle: workspace\.md has no front matter\n {4}Fix: Fix workspace\.md in /,
  );
  expect(existsSync(gone)).toBe(false);
});

/** Week 8 drafted, with a wrong margin added to Gus Bus: one hard problem. */
async function withWrongClaim() {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const GUS = "## Gus Bus {team=sleeper:1}\n";
  const text = await readFile(path, "utf8");
  await writeFile(path, text.replace(GUS, `${GUS}They won by 50 this week.\n`));
  return { dir, txt: join(rankingsDir(dir), "week-08.txt") };
}

/**
 * Three listed leagues for `publish --all`: a clean unpublished draft, one
 * published and unchanged, and one with a wrong claim.
 */
async function threeToPublish() {
  const clean = await fearTheTurtle(8);
  await draft(clean.dir, clean.deps);
  const done = await fearTheTurtle(8);
  await draft(done.dir, done.deps);
  await publish(done.dir, done.deps);
  const wrong = await withWrongClaim();
  const home = await homeListing({
    clean: clean.dir,
    done: done.dir,
    wrong: wrong.dir,
  });
  return { home, clean: clean.dir, wrong: wrong.dir, frozen: week8Frozen };
}

/**
 * The CLI's environment with the clipboard on and a `pbcopy` first on the
 * PATH that writes what it's given to `copied`, the file it names.
 */
async function fakeClipboard(): Promise<{
  env: NodeJS.ProcessEnv;
  copied: string;
}> {
  const bin = await mkdtemp(join(tmpdir(), "lazy-pundit-bin-"));
  const copied = join(bin, "copied.txt");
  await writeFile(join(bin, "pbcopy"), `#!/bin/sh\ncat > '${copied}'\n`, {
    mode: 0o755,
  });
  return {
    env: {
      LAZY_PUNDIT_CLIPBOARD: undefined,
      PATH: `${bin}:${process.env.PATH}`,
    },
    copied,
  };
}

const PUBLISH_ALL_SUMMARY =
  "clean · week 8 · 0 hard, 1 soft · not published\n" +
  "done: skipped, already published and unchanged\n" +
  "wrong · week 8 · 1 hard, 1 soft · not published\n" +
  "  held: fix it or publish it alone\n" +
  "\n" +
  "Will publish: clean\n";

test("publish --all with no terminal lists its leagues, publishes nothing without --yes, and fails", async () => {
  const { home, clean, frozen } = await threeToPublish();

  const result = await cli(home, ["publish", "--all"], "", home);

  expect(result).toEqual({
    code: 1,
    stdout: PUBLISH_ALL_SUMMARY,
    stderr:
      "No terminal to ask in, so nothing was published. Add --yes to publish the leagues under Will publish.\n",
  });
  expect(frozen(clean)).toBe(false);
});

test("publish --all --yes publishes the clean league, holds the wrong one, leaves the clipboard alone and lists each published league's files", async () => {
  const { home, clean, wrong, frozen } = await threeToPublish();
  // The CLI's current folder is the home's real path, as macOS's /tmp isn't.
  const cwd = await realpath(home);
  const shown = (file: string) =>
    `  ${relative(cwd, join(rankingsDir(clean), file))}\n`;
  const clipboard = await fakeClipboard();

  const { code, stdout, stderr } = await cli(
    home,
    ["publish", "--all", "--yes"],
    "",
    home,
    clipboard.env,
  );

  expect({ code, stderr }).toEqual({ code: 1, stderr: "" });
  expect(homeShown(stdout)).toBe(
    `${PUBLISH_ALL_SUMMARY}\n` +
      "Published clean week 8:\n" +
      shown("week-08.txt") +
      shown("week-08.tabloid.html") +
      shown("week-08.broadcast.html") +
      `${NO_CHROME_NOTE}\n`,
  );
  expect(frozen(clean)).toBe(true);
  expect(frozen(wrong)).toBe(false);
  expect(existsSync(clipboard.copied)).toBe(false);
  // The same clipboard takes a single league's publish.
  await cli(wrong, ["publish", "--yes"], "", home, clipboard.env);
  expect(existsSync(clipboard.copied)).toBe(true);
});

test("publish --all with nothing to publish says so", async () => {
  const done = await fearTheTurtle(8);
  await draft(done.dir, done.deps);
  await publish(done.dir, done.deps);
  const home = await homeListing({ done: done.dir });

  const result = await cli(home, ["publish", "--all"], "", home);

  expect(result).toEqual({
    code: 0,
    stdout:
      "done: skipped, already published and unchanged\n\nNothing to publish.\n",
    stderr: "",
  });
});

test("publish --all with a league that fails to publish names it on stderr and fails", async () => {
  const first = await fearTheTurtle(8);
  await draft(first.dir, first.deps);
  const broken = await fearTheTurtle(8);
  await draft(broken.dir, broken.deps);
  await mkdir(join(rankingsDir(broken.dir), "week-08.txt"));
  const home = await homeListing({ broken: broken.dir, first: first.dir });

  const { code, stdout, stderr } = await cli(
    home,
    ["publish", "--all", "--yes"],
    "",
    home,
  );

  expect(code).toBe(1);
  expect(stderr).toMatch(
    /^✗ broken: Published week 8 as edition 1, but couldn't write its text to /,
  );
  expect(stdout).toContain("Published first week 8:\n");
});

test("publish again after the text couldn't be written says the week stays its edition and lists the files it wrote", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  await withOutputMissing(dir, deps, "week-08.txt");

  const { code, stdout } = await cli(dir, ["publish", "--yes"]);

  expect(code).toBe(0);
  expect(homeShown(stdout.slice(stdout.indexOf("Week 8 stays")))).toBe(
    [
      "Week 8 stays edition 1; wrote its missing files:",
      "  pundits/rikhin/2025/week-08.txt",
      "  pundits/rikhin/2025/week-08.tabloid.html",
      "  pundits/rikhin/2025/week-08.broadcast.html",
      NO_CHROME_NOTE,
      "No clipboard found; paste from the .txt file.",
      "",
    ].join("\n"),
  );
});

test("publish --all after a league's text couldn't be written lists its missing outputs as published, outputs missing, and writes them", async () => {
  const broken = await fearTheTurtle(8);
  await draft(broken.dir, broken.deps);
  await withOutputMissing(broken.dir, broken.deps, "week-08.txt");
  const home = await homeListing({ broken: broken.dir });

  const { code, stdout } = await cli(
    home,
    ["publish", "--all", "--yes"],
    "",
    home,
  );

  expect(code).toBe(0);
  expect(stdout).toContain(
    "broken · week 8 · 0 hard, 1 soft · published, outputs missing\n",
  );
  expect(stdout).toMatch(
    /\nWrote broken week 8's missing files, keeping edition 1:\n {2}\S*\/week-08\.txt\n/,
  );
});

test("publish run from the season folder with a style page it can't write prints one message, with paths as the CLI shows them, and fails", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const season = rankingsDir(dir);
  await mkdir(join(season, "week-08.tabloid.html"));

  const { code, stderr } = await cli(season, ["publish", "--yes"]);

  expect(code).toBe(1);
  expect(stderr.trim().split("\n").at(-1)).toBe(
    "Published week 8 as edition 1, wrote its text to week-08.txt (no clipboard found; paste from the .txt file), but couldn't write the Tabloid page to week-08.tabloid.html: it's a folder. The Broadcast page wasn't written either. Move or remove that folder, then run `lazy-pundit publish` again in the league's workspace; that writes what's missing and keeps edition 1.",
  );
  expect(stderr).not.toMatch(/^\s+at /m);
});

test("publish with a hard problem and no answer goes back to editing and fails", async () => {
  const { dir, txt } = await withWrongClaim();

  const { code, stdout } = await cli(dir, ["publish"]);

  expect(code).toBe(1);
  expect(stdout).toContain("w8.margin is 55");
  expect(stdout).toContain("Back to editing; nothing was published.");
  expect(existsSync(txt)).toBe(false);
});

test("publish with a Chrome that fails names each style page it couldn't image, and the publish stands", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const chrome = join(dir, "broken-chrome");
  await writeFile(chrome, "#!/bin/sh\necho boom >&2\nexit 3\n", {
    mode: 0o755,
  });

  const { code, stdout } = await cli(dir, ["publish", "--yes"], "", undefined, {
    CHROME: chrome,
  });

  expect(code).toBe(0);
  expect(stdout).toContain("Published week 8:\n");
  for (const style of ["Tabloid", "Broadcast"]) {
    expect(stdout).toContain(
      `! Couldn't make the ${style} page's style image: Chrome exited (code 3): boom. Open pundits/rikhin/2025/week-08.${style.toLowerCase()}.html in a browser and screenshot it.\n`,
    );
  }
  expect(stdout).not.toContain("no style images were made");
});

test("answering p at the prompt publishes anyway", async () => {
  const { dir, txt } = await withWrongClaim();

  const { code, stdout } = await cli(dir, ["publish"], "p\n");

  expect(code).toBe(0);
  expect(stdout).toContain("Published week 8:");
  expect(stdout).toContain("week-08.tabloid.html");
  expect(stdout).toContain("week-08.broadcast.html");
  expect(homeShown(stdout)).toContain(NO_CHROME_NOTE);
  expect(stdout).toContain("No clipboard found; paste from the .txt file.");
  expect(await readFile(txt, "utf8")).toContain("They won by 50 this week.");
});

test("check on a draft whose snapshot is missing prints the fix on one line and fails", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const id = frontMatter(await readFile(path, "utf8")).snapshot;
  await rm(join(dir, ".snapshots"), { recursive: true });

  const { code, stdout, stderr } = await cli(dir, ["check"]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toBe(
    `week-08.md stands on snapshot ${id}, which is missing from the workspace's snapshots folder, so the draft can't be checked. Move week-08.md out of its season folder and run \`lazy-pundit draft\` to start the week again\n`,
  );
});

test("check on a draft whose snapshot is damaged prints the fix on one line and fails", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const id = frontMatter(await readFile(path, "utf8")).snapshot;
  await writeFile(join(dir, ".snapshots", String(id), "manifest.json"), "{");

  const { code, stdout, stderr } = await cli(dir, ["check"]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toBe(
    `week-08.md stands on snapshot ${id}, which is damaged in the workspace's snapshots folder, so the draft can't be checked. Move week-08.md out of its season folder and run \`lazy-pundit draft\` to start the week again\n`,
  );
});

test("check on a draft with indented front matter prints the fix on one line and fails", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const text = await readFile(path, "utf8");
  await writeFile(
    path,
    withFrontMatter(text, (lines) => lines.map((line) => `  ${line}`)),
  );

  const { code, stdout, stderr } = await cli(dir, ["check"]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toBe(
    "week-08.md: put each front-matter key at the start of its line, with no indent and no braces around the keys\n",
  );
});

test("check on a draft with one front-matter key indented prints what to check on one line and fails", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const text = await readFile(path, "utf8");
  await writeFile(
    path,
    withFrontMatter(text, (lines) =>
      lines.map((line) => (line.startsWith("week:") ? `  ${line}` : line)),
    ),
  );

  const { code, stdout, stderr } = await cli(dir, ["check"]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toBe(
    "week-08.md: the front matter isn't valid YAML; check each key's indent, and use spaces, not tabs\n",
  );
});

test("check on a draft with a value with a colon names the quote fix on stderr and exits 1, leaving the draft as it was", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const broken = withFrontMatter(await readFile(path, "utf8"), (lines) => [
    ...lines,
    "notes: half: time",
  ]);
  await writeFile(path, broken);

  const { code, stdout, stderr } = await cli(dir, ["check"]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toBe(
    "week-08.md: the front matter isn't valid YAML; quote a value that has a colon followed by a space\n",
  );
  expect(await readFile(path, "utf8")).toBe(broken);
});

test("refresh with no change says so, and updates checked_at", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const was = frontMatter(await readFile(path, "utf8"));

  const { code, stdout } = await cli(dir, ["refresh"]);

  expect(code).toBe(0);
  expect(stdout).toBe(`No changes since ${was.data_as_of}.\n${REMINDER_ONLY}`);
  const now = frontMatter(await readFile(path, "utf8"));
  expect(now.checked_at).not.toBe(was.checked_at);
  expect({ ...now, checked_at: was.checked_at }).toEqual(was);
});

test("refresh --full takes a full fetch, and with no change says so", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  const was = frontMatter(await readFile(path, "utf8"));

  const { code, stdout } = await cli(dir, ["refresh", "--full"]);

  expect(code).toBe(0);
  expect(stdout).toBe(`No changes since ${was.data_as_of}.\n${REMINDER_ONLY}`);
});

test("refresh after a settings change says the starting order follows them, not that nothing changed", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  await writeSettings(dir, "method: ffmwr");

  const { code, stdout } = await cli(dir, ["refresh"]);

  expect(code).toBe(0);
  expect(stdout).toContain(
    "The draft recorded another power-score method or weights: its starting order now follows your settings.",
  );
  expect(stdout).not.toContain("No changes since");
});

test("refresh over changed data prints the newly stale claims and the problems list", async () => {
  // Drafted before a correction: Gus Bus's week 8 is 1.8 short of the replay's.
  const { dir, deps } = await fearTheTurtle(8);
  deps.transport = patchingTransport(deps.transport, {
    [`${SLEEPER_API}/league/${FEAR_THE_TURTLE_ID}/matchups/8`]: statCorrection(
      1,
      -1.8,
    ),
  });
  const { path } = await draft(dir, deps);
  const was = frontMatter(await readFile(path, "utf8"));

  const { code, stdout } = await cli(dir, ["refresh"]);

  expect(code).toBe(0);
  expect(stdout).toContain(
    `Data changed since ${was.data_as_of}: week 8 now stands on snapshot `,
  );
  expect(stdout).toContain("Newly stale:\n");
  expect(stdout).toMatch(
    /"53\.2" stale, after a refresh: true when written \(w8\.margin is 53\.2\); now w8\.margin is 55/,
  );
  expect(stdout).toMatch(/Problems: \d+ hard, \d+ soft/);
});

test("publish with a failed fetch says the check didn't happen and still publishes", async () => {
  const { dir, txt } = await withWrongClaim();

  const { code, stderr } = await cli(dir, ["publish", "--yes"], "", undefined, {
    LAZY_PUNDIT_REPLAY: join(FIXTURES, "no-such-snapshot"),
  });

  expect(code).toBe(0);
  expect(stderr).toMatch(/^! couldn't check for data changes or corrections: /);
  expect(existsSync(txt)).toBe(true);
});

test("publish --yes doesn't ask", async () => {
  const { dir, txt } = await withWrongClaim();

  const { code, stdout } = await cli(dir, ["publish", "--yes"]);

  expect(code).toBe(0);
  expect(stdout).not.toContain("Publish anyway");
  expect(existsSync(txt)).toBe(true);
});

test("draft takes --include-in-progress, and with no week in progress drafts as usual", async () => {
  const { dir } = await fearTheTurtle(8);

  const { code, stdout } = await cli(dir, ["draft", "--include-in-progress"]);

  expect(code).toBe(0);
  expect(stdout).toContain("Drafted week 8:");
});

test("draft and check each print the personal-data warning once", async () => {
  const { dir } = await fearTheTurtle(8);
  await writeFile(
    join(dir, "lore.md"),
    "---\nlore: 1\n---\n## Running jokes\n- Bo: 555-123-4567\n",
  );
  const warning = "line 5 (phone number)";

  const drafted = await cli(dir, ["draft"]);
  expect(drafted.code).toBe(0);
  expect(drafted.stderr.split(warning)).toHaveLength(2);

  const checked = await cli(dir, ["check"]);
  expect(checked.stderr.split(warning)).toHaveLength(2);
});

test("draft points to the Stats table on the line after Drafted week", async () => {
  const { dir } = await fearTheTurtle(8);

  const { code, stdout } = await cli(dir, ["draft"]);

  expect(code).toBe(0);
  const lines = stdout.split("\n");
  const drafted = lines.findIndex((l) => l.startsWith("Drafted week 8:"));
  expect(lines[drafted + 1]).toBe(
    "See the stats behind the starting order: lazy-pundit table",
  );
});

/** The table's last lines: a blank line, the stats key, and the final newline. */
const KEY_TAIL = [
  "",
  "All-play: your record if you'd played every team every week, not just your opponent. It shows how good your scores are, without the luck of who you drew.",
  "Form: your average points over your last three weeks played.",
  "Luck: your wins minus the wins your all-play record would expect. Above 0, you've won more than your scores earned.",
  "",
];

test("table prints the Stats table with no fetch, plain when it isn't a terminal", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);

  const { code, stdout, stderr } = await cli(dir, ["table"], "", undefined, {
    LAZY_PUNDIT_REPLAY: join(tmpdir(), "lazy-pundit-no-replay"),
  });

  expect(code).toBe(0);
  expect(stderr).toBe("");
  expect(stdout).not.toContain("\x1b");
  expect(stdout).toBe(renderStatsTable(await statsTable(dir), { bold: false }));
  expect(stdout.split("\n").slice(0, 3)).toEqual([
    "Week 8 draft · data through week 8 · method: ramped blend",
    "",
    expect.stringMatching(
      /^ # {2}Start {2}Team +Record {2}Rank {5}PPG {2}All-play {4}Form {3}Luck {2}Streak$/,
    ),
  ]);
  const lines = stdout.split("\n");
  expect(lines.slice(-5)).toEqual(KEY_TAIL);
  expect(lines[lines.length - 6]).toMatch(/^12 /);
});

test("table --sort orders the rows, and an unknown column fails on one line", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);

  const sorted = await cli(dir, ["table", "--sort", "rank"]);
  const byLuck = await cli(dir, ["table", "--sort", "luck"]);
  const nope = await cli(dir, ["table", "--sort", "nope"]);

  expect(sorted.code).toBe(0);
  expect(sorted.stdout).toBe(
    renderStatsTable(await statsTable(dir, { sort: "rank" }), { bold: false }),
  );
  expect(byLuck.code).toBe(0);
  expect(byLuck.stdout.split("\n").slice(-5)).toEqual(KEY_TAIL);
  expect(nope.code).toBe(1);
  expect(nope.stdout).toBe("");
  expect(nope.stderr).toBe(
    'There\'s no "nope" column to sort by; use start, record, rank, ppg, all-play, form or luck.\n',
  );
});

test("table on a week-0 draft shows no Start, and --sort start refuses on one line", async () => {
  const { dir } = await fearTheTurtle(1);
  const replay = { LAZY_PUNDIT_REPLAY: await preseasonReplay() };
  expect((await cli(dir, ["draft"], "", undefined, replay)).code).toBe(0);

  const piped = await cli(dir, ["table"], "", undefined, replay);
  const byStart = await cli(
    dir,
    ["table", "--sort", "start"],
    "",
    undefined,
    replay,
  );

  expect(piped.code).toBe(0);
  expect(piped.stdout.split("\n").slice(0, 5)).toEqual([
    "Week 0 draft · data through week 0 · method: ramped blend",
    "",
    " #  Start  Team                Record  Rank  PPG  All-play  Form  Luck  Streak",
    " 1      —  Gus Bus             —       —       —  —            —     —  —",
    " 2      —  Wendy's Wire        —       —       —  —            —     —  —",
  ]);
  expect(piped.stdout.split("\n").slice(3, 15)).toHaveLength(12);
  for (const row of piped.stdout.split("\n").slice(3, 15)) {
    expect(row.slice(2, 9)).toBe("      —");
  }
  expect(piped.stdout.split("\n").slice(-5)).toEqual(KEY_TAIL);
  expect(byStart.code).toBe(1);
  expect(byStart.stdout).toBe("");
  expect(byStart.stderr).toBe(
    "A preseason draft has no starting order, so there's no Start to sort by; use record, rank, ppg, all-play, form or luck.\n",
  );
});

test("table with no draft prints check's message on one line and fails", async () => {
  const { dir } = await fearTheTurtle(8);

  const { code, stdout, stderr } = await cli(dir, ["table"]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  // The CLI names the folder by its real path, which on macOS starts /private.
  expect(stderr).toMatch(
    /^No draft in \/.*\/pundits\/rikhin\/2025; run `lazy-pundit draft` first\n$/,
  );
});

test("--help lists table", async () => {
  const { stdout } = await cli(tmpdir(), ["--help"]);

  expect(stdout).toMatch(/^ {2}table .*Stats table/m);
});

test("--help lists move", async () => {
  const { stdout } = await cli(tmpdir(), ["--help"]);

  expect(stdout).toMatch(/^ {2}move <team> <place> +Move a team's section/m);
});

test("move prints the new order, the moved team marked with its starting place, and points to check", async () => {
  const { dir } = await draftedWeek8();

  const { code, stdout, stderr } = await cli(dir, ["move", "7", "1"]);

  expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  expect(stdout).toBe(
    [
      "Moved Tank Brigade to 1 in week-08.md:",
      "   1  Tank Brigade  ← moved (starting place 7)",
      "   2  Bench Mob",
      "   3  Bye Bye Bea",
      "   4  Red Zone Rascals",
      "   5  Frank's FAAB Fund",
      "   6  Snap Judgement",
      "   7  Gus Bus",
      "   8  Wendy's Wire",
      "   9  Baron Von Trade",
      "  10  Kim Possible Kicks",
      "  11  Pylon Patrol",
      "  12  Hail Mary Hustle",
      "Run lazy-pundit check to see the draft's problems.",
      "",
    ].join("\n"),
  );
});

test("move to the team's own place says so and exits 0; an unknown team fails", async () => {
  const { dir, path } = await draftedWeek8();
  const before = await readFile(path, "utf8");

  const same = await cli(dir, ["move", "Bench Mob", "1"]);
  const unknown = await cli(dir, ["move", "Bench Mobb", "2"]);

  expect(same).toEqual({
    code: 0,
    stdout:
      "Bench Mob is already at 1 in week-08.md, so nothing was written.\n",
    stderr: "",
  });
  expect(unknown.code).toBe(1);
  expect(unknown.stderr).toBe(
    'No team in week-08.md matches "Bench Mobb": use a team\'s name, a nickname or its place, 1 to 12.\n',
  );
  expect(await readFile(path, "utf8")).toBe(before);
});

/** The version in package.json, read from its text as a tester would. */
async function versionInPackageJson() {
  const text = await readFile(join(CLI, "..", "..", "package.json"), "utf8");
  return (JSON.parse(text) as { version: string }).version;
}

test("--version and -V print package.json's version, and --help lists them", async () => {
  const version = await versionInPackageJson();

  for (const flag of ["--version", "-V"]) {
    const { code, stdout } = await cli(tmpdir(), [flag]);
    expect(code).toBe(0);
    expect(stdout).toBe(`${version}\n`);
  }
  const { stdout } = await cli(tmpdir(), ["--help"]);
  expect(stdout).toMatch(/^ {2}-V, --version /m);
});

const OPEN_LINE =
  /^Open http:\/\/127\.0\.0\.1:(\d+) in VS Code's Simple Browser or any browser$/;

/**
 * Runs `preview` in `cwd` until its first line, checks the page answers at
 * the URL it prints, then interrupts it as Ctrl-C would and gives its port
 * and how it ended.
 */
async function previewRun(cwd: string, args: string[], home?: string) {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd,
    env: await cliEnv(home),
  });
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });
  const closed = new Promise<number | null>((resolve) =>
    child.on("close", (code) => resolve(code)),
  );
  const firstLine = await new Promise<string>((resolve, reject) => {
    child.stdout.on("data", (d) => {
      stdout += d;
      if (stdout.includes("\n")) resolve(stdout);
    });
    child.on("close", () => reject(new Error(`exited: ${stdout}${stderr}`)));
  });
  const [line] = firstLine.split("\n");
  const port = Number(OPEN_LINE.exec(line as string)?.[1]);
  const answer = Number.isNaN(port)
    ? 0
    : (await fetch(`http://127.0.0.1:${port}`)).status;
  child.kill("SIGINT");
  const code = await closed;
  return { line, port, answer, code, stdout, stderr };
}

/** Whether nothing holds `port` on 127.0.0.1. */
function portFree(port: number): Promise<boolean> {
  const server = createServer();
  return new Promise((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

test("preview prints where its page is, serves it until Ctrl-C, then frees the port", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);

  const run = await previewRun(dir, ["preview"]);

  expect(run.line).toMatch(OPEN_LINE);
  expect(run.port).toBeGreaterThanOrEqual(4790);
  expect(run.answer).toBe(200);
  expect(run.stdout).toBe(`${run.line}\n`);
  expect(run.code).toBe(0);
  expect(await portFree(run.port)).toBe(true);
});

test("preview with --league serves that workspace's page from any folder", async () => {
  const { dir, deps } = await fearTheTurtle(8);
  await draft(dir, deps);
  const home = await homeListing({ "fear-the-turtle": dir });

  const run = await previewRun(
    home,
    ["--league", "fear-the-turtle", "preview"],
    home,
  );

  expect(run.line).toMatch(OPEN_LINE);
  expect(run.answer).toBe(200);
  expect(run.code).toBe(0);
  expect(await portFree(run.port)).toBe(true);
});

test("preview outside a workspace without --league stops with check's message", async () => {
  const outside = await mkdtemp(join(tmpdir(), "lazy-pundit-outside-"));

  const { code, stdout, stderr } = await cli(outside, ["preview"]);

  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toMatch(
    /^No workspace\.md in .*lazy-pundit-outside-\w+ or any folder above it\. Run the command inside a league workspace, or pass --league <slug>\.\n$/,
  );
});
