import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { draft, type LlmRequest, revise } from "../src/index.ts";
import { FIRST_DRAFT_SYSTEM } from "../src/prompt.ts";
import { REVISION_SYSTEM } from "../src/revision-prompt.ts";
import { scriptedLlm } from "./support/llm.ts";
import {
  atWeek,
  fearTheTurtle,
  published,
  rankingsDir,
  withFrontMatter,
} from "./support/workspace.ts";

const KEY = "sk-ant-api03-test-key";
const HUSTLE = "## Hail Mary Hustle {team=sleeper:9}\n";
const INTRO = "## Intro {intro}\n";

/** What one published week cites: words put at the start of its intro and the Hustle's blurb. */
interface Cited {
  intro?: string;
  hustle?: string;
}

/**
 * Fear The Turtle with a frozen copy of each week in `weeks` (week 8's
 * stat-line ranking, its week changed), its intro and the Hustle's blurb
 * opening with the given cited words, and deps for week 9 with a key and
 * a scripted LLM.
 */
async function publishedWeeks(
  weeks: Record<number, Cited>,
  ...replies: string[]
) {
  const ws = await fearTheTurtle(8);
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
        "What the last published weeks cited from the lore. Don't reuse these words, or the joke behind them, unless this week calls back to one on purpose, or the pundit's instruction asks for it.",
        `- w6 {lore=manager:bo}: "the league's dentist"`,
        `- w8 {lore=league}: "the 2019 trade veto"`,
        "",
        "",
      ].join("\n"),
    );
  });
});
