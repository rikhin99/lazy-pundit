import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  check,
  draft,
  type LlmRequest,
  problemLine,
  revise,
} from "../src/index.ts";
import { FIRST_DRAFT_SYSTEM } from "../src/prompt.ts";
import { REVISION_SYSTEM } from "../src/revision-prompt.ts";
import { scriptedLlm } from "./support/llm.ts";
import {
  atWeek,
  fearTheTurtle,
  preseasonDraft,
  published,
  rankingsDir,
  withFrontMatter,
  writeLore,
  writeWeekNote,
} from "./support/workspace.ts";

const KEY = "sk-ant-api03-test-key";
const HUSTLE = "## Hail Mary Hustle {team=sleeper:9}\n";
const INTRO = "## Intro {intro}\n";

/** What one published week cites: words put at the start of its intro and the Hustle's blurb. */
interface Cited {
  intro?: string;
  hustle?: string;
}

/** A lore section's heading and entry, as `LORE` writes it. */
const SECTION = {
  league: "## League\n- Founded in a pub\n",
  bo: "## {manager=bo}\n- Bo is a dentist\n",
  cy: "## {manager=cy}\n- Cy punted in 2018\n",
  gone: "## {manager=gone}\n- Still on dial-up\n",
  runningJokes: "## Running Jokes\n- The 2019 trade veto\n",
};

/** Lore with every section these tests cite. */
const LORE = Object.values(SECTION).join("\n");

/**
 * Fear The Turtle with `LORE` and a frozen copy of each week in `weeks`
 * (week 8's stat-line ranking, its week changed), its intro and the
 * Hustle's blurb opening with the given cited words, and deps for week 9
 * with a key and a scripted LLM.
 */
async function publishedWeeks(
  weeks: Record<number, Cited>,
  ...replies: string[]
) {
  const ws = await fearTheTurtle(8);
  await writeLore(ws.dir, LORE);
  await draft(ws.dir, ws.deps);
  await published(ws.dir, ws.deps);
  const dir = rankingsDir(ws.dir);
  const week8 = await readFile(join(dir, "week-08.published.md"), "utf8");
  await rm(join(dir, "week-08.published.md"));
  await rm(join(dir, "week-08.md"));
  for (const [week, cited] of Object.entries(weeks)) {
    let text = withFrontMatter(week8, (lines) =>
      lines.map((l) => (l === "week: 8" ? `week: ${week}` : l)),
    );
    if (cited.intro) text = text.replace(INTRO, `${INTRO}${cited.intro} `);
    if (cited.hustle) text = text.replace(HUSTLE, `${HUSTLE}${cited.hustle} `);
    await writeFile(
      join(dir, `week-${week.padStart(2, "0")}.published.md`),
      text,
    );
  }
  const llm = scriptedLlm(...(replies.length > 0 ? replies : ["nothing"]));
  const deps = {
    ...atWeek(ws.deps, 9),
    llm,
    env: { ...ws.deps.env, anthropicApiKey: KEY },
  };
  return { dir: ws.dir, deps, llm };
}

/** The `## Recent lore` block of a prompt, through the blank line after it. */
function recentLore(prompt: string): string | undefined {
  return /## Recent lore\n[\s\S]*?\n\n/.exec(prompt)?.[0];
}

const FIRST_DRAFT_LINE =
  "What the last published weeks cited from the lore. Don't reuse these words, or the joke behind them, unless this week calls back to one on purpose.";

const REVISION_LINE =
  "What the last published weeks cited from the lore. Don't reuse these words, or the joke behind them, unless this week calls back to one on purpose, or the pundit's instruction asks for it.";

describe("the seasoning rule", () => {
  test("is in the first draft's instructions and not a revision's", () => {
    const rule =
      "Lore is seasoning, not a quota: use a lore entry only where this week gives a reason, such as a result, a matchup between people with history, a rivalry week or a stat that echoes a manager's history. Most blurbs use none, and a ranking uses a few.";
    expect(FIRST_DRAFT_SYSTEM).toContain(rule);
    expect(REVISION_SYSTEM).not.toContain(rule);
  });
});

describe("recent lore in the prompt", () => {
  test("lists the last three published weeks' lore citations, oldest first, the intro's before the teams'", async () => {
    const { dir, deps, llm } = await publishedWeeks({
      5: { hustle: "[the 2018 punt]{lore=manager:cy}" },
      6: { hustle: "[the league's dentist]{lore=manager:bo}" },
      7: {
        intro: "[the 2019 trade veto]{lore=league}",
        hustle: "[still on dial-up]{lore=manager:gone}",
      },
      8: { intro: "[the 2019 trade veto]{lore=league}" },
    });

    await draft(dir, deps);

    const { prompt } = llm.requests[0] as LlmRequest;
    expect(recentLore(prompt)).toBe(
      [
        "## Recent lore",
        FIRST_DRAFT_LINE,
        `- w6 {lore=manager:bo}: "the league's dentist"`,
        `- w7 {lore=league}: "the 2019 trade veto"`,
        `- w7 {lore=manager:gone}: "still on dial-up"`,
        `- w8 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
    expect(prompt.indexOf("## Recent lore")).toBeLessThan(
      prompt.indexOf("## League-wide items"),
    );
  });

  test("a recent published week that can't be read is left out, and the draft goes on", async () => {
    const { dir, deps, llm } = await publishedWeeks({
      6: { hustle: "[the league's dentist]{lore=manager:bo}" },
      7: { hustle: "[still on dial-up]{lore=manager:gone}" },
      8: { intro: "[the 2019 trade veto]{lore=league}" },
    });
    await writeFile(
      join(rankingsDir(dir), "week-07.published.md"),
      "not a ranking",
    );

    await draft(dir, deps);

    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
      [
        "## Recent lore",
        FIRST_DRAFT_LINE,
        `- w6 {lore=manager:bo}: "the league's dentist"`,
        `- w8 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a recent published week whose file can't be opened is left out too",
    async () => {
      const { dir, deps, llm } = await publishedWeeks({
        6: { hustle: "[the league's dentist]{lore=manager:bo}" },
        7: { hustle: "[still on dial-up]{lore=manager:gone}" },
        8: {},
      });
      await chmod(join(rankingsDir(dir), "week-07.published.md"), 0o000);

      await draft(dir, deps);

      expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
        [
          "## Recent lore",
          FIRST_DRAFT_LINE,
          `- w6 {lore=manager:bo}: "the league's dentist"`,
          "",
          "",
        ].join("\n"),
      );
    },
  );

  test("published weeks with no lore citation give no block", async () => {
    const { dir, deps, llm } = await publishedWeeks({
      7: { hustle: "[1-6]{ev=record}" },
      8: {},
    });

    await draft(dir, deps);

    expect((llm.requests[0] as LlmRequest).prompt).not.toContain(
      "## Recent lore",
    );
  });

  test("no published week gives no block", async () => {
    const { dir, deps, llm } = await publishedWeeks({});

    await draft(dir, deps);

    expect((llm.requests[0] as LlmRequest).prompt).not.toContain(
      "## Recent lore",
    );
  });

  test("a gate retry's prompt carries the same block", async () => {
    const wrong = "## {team=sleeper:9}\nA record of [9-9]{ev=record}.";
    const { dir, deps, llm } = await publishedWeeks(
      { 8: { hustle: "[the league's dentist]{lore=manager:bo}" } },
      wrong,
      wrong,
    );

    await draft(dir, deps);

    expect(llm.requests.length).toBeGreaterThan(1);
    const block = [
      "## Recent lore",
      FIRST_DRAFT_LINE,
      `- w8 {lore=manager:bo}: "the league's dentist"`,
      "",
      "",
    ].join("\n");
    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(block);
    expect(recentLore((llm.requests[1] as LlmRequest).prompt)).toBe(block);
  });

  test("leaves out a published week note's citations, which raise no lore repeat", async () => {
    const { dir, deps, llm } = await publishedWeeks(
      {
        7: { intro: "[the 2019 trade veto]{lore=league}" },
        8: { hustle: "[the kayak bet]{lore=week}" },
      },
      "nothing",
    );

    await draft(dir, deps);
    await rm(join(rankingsDir(dir), "week-09.md"));
    await rm(join(rankingsDir(dir), "week-09.llm.md"), { force: true });
    await citedDraft(dir, deps, {
      "Bench Mob": "[the kayak bet]{lore=week}",
      "Gus Bus": "[The kayak bet]{lore=league}",
    });

    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
      [
        "## Recent lore",
        FIRST_DRAFT_LINE,
        `- w7 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
    expect(await loreProblems(dir)).toEqual([]);
  });

  test("a revision's prompt has the block, with the pundit's instruction as a reason to reuse", async () => {
    const { dir, deps, llm } = await publishedWeeks({
      6: { hustle: "[the league's dentist]{lore=manager:bo}" },
      8: { intro: "[the 2019 trade veto]{lore=league}" },
    });
    const { anthropicApiKey: _, ...noKey } = deps.env;
    await draft(dir, { ...deps, env: noKey });

    await revise(dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "make it shorter",
      yes: true,
    });

    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
      [
        "## Recent lore",
        REVISION_LINE,
        `- w6 {lore=manager:bo}: "the league's dentist"`,
        `- w8 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
  });
});

/** A draft's text with `words` put at the start of the named section's blurb ("Intro" or a team's name). */
function citedUnder(text: string, name: string, words: string): string {
  const heading = new RegExp(`^## ${name} \\{[^}]*\\}\\n`, "m");
  expect(text).toMatch(heading);
  return text.replace(heading, (h) => `${h}${words} `);
}

/**
 * Drafts week 9 without a key (stat lines) and puts each section's cited
 * words at the start of its blurb, keyed by the section's heading name
 * ("Intro" or a team's name). Returns the draft's text after.
 */
async function citedDraft(
  dir: string,
  deps: Awaited<ReturnType<typeof publishedWeeks>>["deps"],
  cited: Record<string, string>,
): Promise<string> {
  const { anthropicApiKey: _, ...noKey } = deps.env;
  const { path } = await draft(dir, { ...deps, env: noKey });
  let text = await readFile(path, "utf8");
  for (const [name, words] of Object.entries(cited)) {
    text = citedUnder(text, name, words);
  }
  await writeFile(path, text);
  return text;
}

/** The 1-based file line just under a section's heading, where its cited words start. */
function lineUnder(text: string, name: string): number {
  return text.split("\n").findIndex((l) => l.startsWith(`## ${name} {`)) + 2;
}

const loreProblems = async (dir: string) =>
  (await check(dir)).problems.filter((p) => p.kind.startsWith("lore-"));

describe("check's lore repeats", () => {
  test("lists a citation whose words match recent lore's, ignoring case, spacing and end punctuation, naming the latest week", async () => {
    const { dir, deps } = await publishedWeeks({
      7: { intro: "[the 2019 trade veto]{lore=league}" },
      8: { hustle: "[the 2019 trade veto]{lore=league}" },
    });
    const text = await citedDraft(dir, deps, {
      "Bench Mob": `["The 2019  trade veto!"]{lore=league}`,
    });

    const problems = await loreProblems(dir);
    expect(problems).toEqual([
      {
        severity: "soft",
        team: "sleeper:3",
        section: "Bench Mob",
        line: lineUnder(text, "Bench Mob"),
        text: '"The 2019  trade veto!"',
        kind: "lore-repeat",
        reason: "repeats the lore joke from week 8 ({lore=league})",
      },
    ]);
    expect(problems.map(problemLine)).toEqual([
      `· line ${lineUnder(text, "Bench Mob")} Bench Mob: ""The 2019  trade veto!"" lore repeat: repeats the lore joke from week 8 ({lore=league})`,
    ]);
  });

  test("other words, or words cited more than three published weeks back, aren't a repeat", async () => {
    const { dir, deps } = await publishedWeeks({
      5: { hustle: "[the 2018 punt]{lore=manager:cy}" },
      6: {},
      7: {},
      8: {
        intro: "[the 2019 trade veto]{lore=league}",
        hustle: "[!]{lore=league}",
      },
    });
    await citedDraft(dir, deps, {
      "Bench Mob": "[the 2018 punt]{lore=manager:cy}",
      "Gus Bus": "[the 2019 trade]{lore=league}",
      "Tank Brigade": "[?]{lore=league}",
    });

    expect(await loreProblems(dir)).toEqual([]);
  });

  /**
   * Weeks 7 and 8 each cite words the draft repeats; week 7's frozen copy
   * is then spoiled (week 8's is the movement baseline, which `check`
   * refuses when damaged), so only week 8's repeat is left.
   */
  async function spoiledWeek7(spoil: (path: string) => Promise<void>) {
    const { dir, deps } = await publishedWeeks({
      7: { hustle: "[still on dial-up]{lore=manager:gone}" },
      8: { hustle: "[the league's dentist]{lore=manager:bo}" },
    });
    const text = await citedDraft(dir, deps, {
      "Bench Mob": "[still on dial-up]{lore=manager:gone}",
      "Gus Bus": "[the league's dentist]{lore=manager:bo}",
    });
    await spoil(join(rankingsDir(dir), "week-07.published.md"));

    expect(await loreProblems(dir)).toEqual([
      {
        severity: "soft",
        team: "sleeper:1",
        section: "Gus Bus",
        line: lineUnder(text, "Gus Bus"),
        text: "the league's dentist",
        kind: "lore-repeat",
        reason: "repeats the lore joke from week 8 ({lore=manager:bo})",
      },
    ]);
  }

  test("a recent week whose frozen copy can't be parsed is passed over, and the others still count", async () => {
    await spoiledWeek7((path) => writeFile(path, "not a ranking"));
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a recent week whose frozen copy can't be opened is passed over, and the others still count",
    async () => {
      await spoiledWeek7((path) => chmod(path, 0o000));
    },
  );
});

describe("a lore section removed after it was cited", () => {
  /** Weeks 7 and 8 citing `{lore=manager:gone}` and `{lore=league}`. */
  const goneAndLeague = () =>
    publishedWeeks({
      7: { hustle: "[still on dial-up]{lore=manager:gone}" },
      8: { intro: "[the 2019 trade veto]{lore=league}" },
    });

  /** Rewrites `lore.md` as `LORE` without its `manager:gone` section. */
  const removeGone = (dir: string) =>
    writeLore(dir, LORE.replace(`${SECTION.gone}\n`, ""));

  test("leaves the prompt's recent lore, and a section still in lore.md stays", async () => {
    const { dir, deps, llm } = await goneAndLeague();
    await removeGone(dir);

    await draft(dir, deps);

    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
      [
        "## Recent lore",
        FIRST_DRAFT_LINE,
        `- w8 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
  });

  test("leaves a revision's recent lore", async () => {
    const { dir, deps, llm } = await goneAndLeague();
    const { anthropicApiKey: _, ...noKey } = deps.env;
    await draft(dir, { ...deps, env: noKey });
    await removeGone(dir);

    await revise(dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "make it shorter",
      yes: true,
    });

    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
      [
        "## Recent lore",
        REVISION_LINE,
        `- w8 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
  });

  test("with every cited section removed, the prompt has no block", async () => {
    const { dir, deps, llm } = await goneAndLeague();
    await writeLore(dir, SECTION.bo);

    await draft(dir, deps);

    expect((llm.requests[0] as LlmRequest).prompt).not.toContain(
      "## Recent lore",
    );
  });

  test("an Off limits heading's citations leave it, though the heading stays, since it's no lore section", async () => {
    const { dir, deps, llm } = await publishedWeeks({
      7: { hustle: "[their breakup]{lore=off-limits}" },
      8: { intro: "[the 2019 trade veto]{lore=league}" },
    });
    await writeLore(dir, `${LORE}\n## Off limits\n- relationships\n`);

    await draft(dir, deps);

    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
      [
        "## Recent lore",
        FIRST_DRAFT_LINE,
        `- w8 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
  });

  test("with no lore.md, the prompt has no block", async () => {
    const { dir, deps, llm } = await goneAndLeague();
    await rm(join(dir, "lore.md"));

    await draft(dir, deps);

    expect((llm.requests[0] as LlmRequest).prompt).not.toContain(
      "## Recent lore",
    );
  });

  test("raises no lore repeat, as it does while the section exists", async () => {
    const { dir, deps } = await goneAndLeague();
    const text = await citedDraft(dir, deps, {
      "Bench Mob": "[still on dial-up]{lore=manager:gone}",
    });
    expect(await loreProblems(dir)).toEqual([
      {
        severity: "soft",
        team: "sleeper:3",
        section: "Bench Mob",
        line: lineUnder(text, "Bench Mob"),
        text: "still on dial-up",
        kind: "lore-repeat",
        reason: "repeats the lore joke from week 7 ({lore=manager:gone})",
      },
    ]);

    await removeGone(dir);

    expect(await loreProblems(dir)).toEqual([]);
  });

  test("a heading whose case and spacing changed, still cited by the same tag, keeps its citations", async () => {
    const { dir, deps, llm } = await publishedWeeks({
      8: { hustle: "[the 2019 trade veto]{lore=running-jokes}" },
    });
    await writeLore(
      dir,
      LORE.replace("## Running Jokes\n", "## RUNNING   jokes\n"),
    );

    await draft(dir, deps);

    expect(recentLore((llm.requests[0] as LlmRequest).prompt)).toBe(
      [
        "## Recent lore",
        FIRST_DRAFT_LINE,
        `- w8 {lore=running-jokes}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
  });
});

describe("check's lore-heavy item", () => {
  const heavy = (citing: number, sections: number) => ({
    severity: "soft",
    team: null,
    section: "League",
    line: null,
    text: "",
    kind: "lore-heavy",
    reason: `lore in ${citing} of ${sections} sections; most blurbs use none, and a ranking uses a few`,
  });

  test("is listed when more than a third of the sections cite lore, the intro counting as one", async () => {
    const { dir, deps } = await publishedWeeks({ 8: {} });
    await citedDraft(dir, deps, {
      Intro: "[the 2019 trade veto]{lore=league}",
      "Bench Mob": "[the league's dentist]{lore=manager:bo}",
      "Gus Bus": "[still on dial-up]{lore=manager:gone}",
      "Tank Brigade": "[the 2018 punt]{lore=manager:cy}",
      "Snap Judgement": "[the snap]{lore=league}",
    });

    const problems = await loreProblems(dir);
    expect(problems).toEqual([heavy(5, 13)]);
    expect(problems.map(problemLine)).toEqual([
      "· League: lore-heavy: lore in 5 of 13 sections; most blurbs use none, and a ranking uses a few",
    ]);
  });

  test("isn't listed at a third, a section with two citations counting once", async () => {
    const { dir, deps } = await publishedWeeks({ 8: {} });
    await citedDraft(dir, deps, {
      Intro: "[the 2019 trade veto]{lore=league}",
      "Bench Mob":
        "[the league's dentist]{lore=manager:bo} [and the floss]{lore=manager:bo}",
      "Gus Bus": "[still on dial-up]{lore=manager:gone}",
      "Tank Brigade": "[the 2018 punt]{lore=manager:cy}",
    });

    expect(await loreProblems(dir)).toEqual([]);
  });

  /**
   * A week-9 draft with a week note: four sections cite `lore.md` and five
   * cite only the note, `snap` added to Snap Judgement's citation.
   */
  async function weekNoted(snap = "") {
    const { dir, deps } = await publishedWeeks({ 8: {} });
    await writeWeekNote(dir, 9, "Bea bet a kayak on the Rascals.\n");
    const week = "[the kayak bet]{lore=week}";
    await citedDraft(dir, deps, {
      Intro: "[the 2019 trade veto]{lore=league}",
      "Bench Mob": "[the league's dentist]{lore=manager:bo}",
      "Gus Bus": "[still on dial-up]{lore=manager:gone}",
      "Tank Brigade": "[the 2018 punt]{lore=manager:cy}",
      "Snap Judgement": `${week}${snap}`,
      "Bye Bye Bea": week,
      "Red Zone Rascals": week,
      "Pylon Patrol": week,
      "Wendy's Wire": week,
    });
    return dir;
  }

  test("doesn't count a section whose only lore is the week note's", async () => {
    expect(await loreProblems(await weekNoted())).toEqual([]);
  });

  test("counts a section citing the week note and lore.md, and only lore.md's sections", async () => {
    const dir = await weekNoted(" [the snap]{lore=league}");

    expect(await loreProblems(dir)).toEqual([heavy(5, 13)]);
  });

  /** A week-0 draft (12 teams, no intro) with lore cited in the first `citing` of five teams. */
  async function weekZero(citing: number) {
    const { dir, result, text } = await preseasonDraft();
    const teams = [
      "Gus Bus",
      "Bench Mob",
      "Pylon Patrol",
      "Tank Brigade",
      "Snap Judgement",
    ];
    await writeFile(
      result.path,
      teams
        .slice(0, citing)
        .reduce(
          (t, name) => citedUnder(t, name, "[a joke]{lore=league}"),
          text,
        ),
    );
    return dir;
  }

  test("is listed on a week-0 draft too", async () => {
    expect(await loreProblems(await weekZero(5))).toEqual([heavy(5, 12)]);
  });

  test("isn't listed at exactly a third", async () => {
    expect(await loreProblems(await weekZero(4))).toEqual([]);
  });
});
