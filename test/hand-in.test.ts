import { access, chmod, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  assistantPrompt,
  draft,
  handIn,
  type LlmRequest,
  revise,
} from "../src/index.ts";
import { parseLlmProseFile } from "../src/llm-prose-file.ts";
import { scriptedLlm } from "./support/llm.ts";
import { withLlm } from "./support/revision.ts";
import {
  fearTheTurtle,
  highScore,
  introOf,
  llmProsePath,
  preseasonDraft,
  week8Reply,
  withoutReminder,
  writeLeagueFile,
  writeLore,
  writePersona,
} from "./support/workspace.ts";

describe("prompt", () => {
  test("prints the first-draft instructions and prompt the provider path builds for the same draft", async () => {
    const keyed = await fearTheTurtle(8);
    const llm = scriptedLlm("");
    keyed.deps.llm = llm;
    keyed.deps.env.anthropicApiKey = "sk-ant-api03-test-key";
    await draft(keyed.dir, keyed.deps);
    const { dir, deps } = await fearTheTurtle(8);
    await draft(dir, deps);

    const printed = await assistantPrompt(dir);

    const sent = llm.requests[0] as LlmRequest;
    expect(printed.system).toBe(sent.system);
    expect(printed.prompt).toBe(sent.prompt);
  });

  test("reads lore.md as it is when run, not as it was at draft", async () => {
    const { dir, deps } = await fearTheTurtle(8);
    await draft(dir, deps);
    await writeLore(dir, "## League\n- The 2019 trade veto still stings\n");

    const { prompt } = await assistantPrompt(dir);

    expect(prompt).toContain("The 2019 trade veto still stings");
  });

  test("refuses lore with a {local} entry before giving anything", async () => {
    const { dir, deps } = await fearTheTurtle(8);
    await draft(dir, deps);
    await writeLore(dir, "## League\n- A secret {local}\n");
    const warned: string[] = [];

    await expect(
      assistantPrompt(dir, { onWarnings: (w) => warned.push(...w) }),
    ).rejects.toThrow(
      "lore.md line 5: local-only isn't supported yet; remove the entry or the marker",
    );
    expect(warned).toEqual([]);
  });

  test("refuses a preseason draft", async () => {
    const { dir } = await preseasonDraft();

    await expect(assistantPrompt(dir)).rejects.toThrow(
      "A preseason draft takes no LLM text, so an assistant can't write it until week 1 is scored.",
    );
  });
});

const HUSTLE = "sleeper:9";
/** The first line of a hand-in's retry, in place of the first-draft prompt. */
const HAND_IN_POINTER =
  "The rules, evidence and reply format are as in the prompt you were given, which `lazy-pundit prompt` prints again.";

/** A no-key week 8 draft and a file to hand in holding `reply`. */
async function drafted(reply: string) {
  const ws = await fearTheTurtle(8);
  const result = await draft(ws.dir, ws.deps);
  const file = join(ws.dir, "reply.md");
  await writeFile(file, reply);
  return {
    ...ws,
    path: result.path,
    before: await readFile(result.path, "utf8"),
    file,
  };
}

describe("draft --from", () => {
  test("writes each section of a passing reply into the latest draft, with its tags, leaving the rest", async () => {
    const { dir, path, before, file } = await drafted(
      `## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n\n##{team=${HUSTLE}}\nThe Hustle [lost to]{ev=w8.result} [Tank Brigade]{ev=w8.opponent} again.\n`,
    );

    const result = await handIn(dir, file);

    const text = await readFile(path, "utf8");
    expect(result.path).toBe(path);
    expect(text).toContain(
      `## Hail Mary Hustle {team=${HUSTLE}}\nThe Hustle [lost to]{ev=w8.result} [Tank Brigade]{ev=w8.opponent} again.\n`,
    );
    expect(text).toContain(
      "## Intro {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n",
    );
    const unnamed = /## Tank Brigade \{team=[^}]+\}\n[^\n]*\n/;
    expect(text.match(unnamed)?.[0]).toBe(before.match(unnamed)?.[0]);
    expect(withoutReminder(result.problems)).toEqual([]);
  });

  test("gates a section against lore as it is at hand-in time", async () => {
    const { dir, path, file } = await drafted(
      `## {team=${HUSTLE}}\nStill bitter about [the trade veto]{lore=league}.\n`,
    );
    await writeLore(dir, "## League\n- The 2019 trade veto still stings\n");

    await handIn(dir, file);

    expect(await readFile(path, "utf8")).toContain(
      "Still bitter about [the trade veto]{lore=league}.",
    );
  });

  test("records handed-in sections as the assistant's beside the provider's, with no spend and no transcript", async () => {
    const ws = await fearTheTurtle(8);
    ws.deps.llm = scriptedLlm(await week8Reply());
    ws.deps.env.anthropicApiKey = "sk-ant-api03-test-key";
    const { path } = await draft(ws.dir, ws.deps);
    const spend = join(ws.deps.configDir, "spend.yaml");
    const spent = await readFile(spend, "utf8");
    const transcripts = await readdir(join(ws.dir, "transcripts"), {
      recursive: true,
    });
    const file = join(ws.dir, "reply.md");
    await writeFile(file, `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`);

    await handIn(ws.dir, file);

    const prose = parseLlmProseFile(
      "week-08.llm.md",
      await readFile(llmProsePath(path), "utf8"),
    );
    expect(prose.prose.blurbs[HUSTLE]).toBe("The Hustle, still hustling.");
    expect(prose.prose.intro).toMatch(/^What a week\./);
    expect(prose.assistant).toEqual([HUSTLE]);
    expect(await readFile(spend, "utf8")).toBe(spent);
    expect(
      await readdir(join(ws.dir, "transcripts"), { recursive: true }),
    ).toEqual(transcripts);
  });

  test("a provider revision of a handed-in section records it as the provider's again", async () => {
    const { dir, deps, path, file } = await drafted(
      `## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n\n## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
    await handIn(dir, file);
    deps.llm = scriptedLlm(
      `## {team=${HUSTLE}}\nThe Hustle sit at [1-7]{ev=record}.`,
    );
    deps.env.anthropicApiKey = "sk-ant-api03-test-key";

    await revise(dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "x",
      yes: true,
    });

    const prose = parseLlmProseFile(
      "week-08.llm.md",
      await readFile(llmProsePath(path), "utf8"),
    );
    expect(prose.prose.blurbs[HUSTLE]).toBe(
      "The Hustle sit at [1-7]{ev=record}.",
    );
    expect(prose.assistant).toEqual(["intro"]);
  });

  test("a reply file that isn't there is refused, saying so", async () => {
    const { dir, path, before } = await drafted("");

    await expect(handIn(dir, join(dir, "nope.md"))).rejects.toThrow(
      `Can't read ${join(dir, "nope.md")}, so nothing was handed in: it isn't there`,
    );
    expect(await readFile(path, "utf8")).toBe(before);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a reply file that can't be opened is refused, saying why",
    async () => {
      const { dir, file } = await drafted(`## {team=${HUSTLE}}\nA blurb.\n`);
      await chmod(file, 0o000);

      await expect(handIn(dir, file)).rejects.toThrow(
        `Can't read ${file}, so nothing was handed in: EACCES`,
      );
    },
  );

  test("an intro for a draft with no intro section is refused with the fix, which works", async () => {
    const reply = "## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n";
    const { dir, path, before, file } = await drafted(reply);
    const intro = `## Intro {intro}\n${introOf(before)}\n\n`;
    await writeFile(path, before.replace(intro, ""));

    await expect(handIn(dir, file)).rejects.toThrow(
      'line 1: week-08.md has no intro section; add a "## Intro {intro}" heading with a line under it, above the first team or group, then hand in again with --force',
    );
    const firstTeam = (await readFile(path, "utf8")).indexOf("\n## ") + 1;
    const without = await readFile(path, "utf8");
    await writeFile(
      path,
      `${without.slice(0, firstTeam)}## Intro {intro}\nTBD\n\n${without.slice(firstTeam)}`,
    );
    await handIn(dir, file, { force: true });

    expect(await readFile(path, "utf8")).toContain(
      "## Intro {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n",
    );
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "an LLM prose file it can't write stops the hand-in before the draft is written",
    async () => {
      const { dir, path, file } = await drafted(
        `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
      );
      await handIn(dir, file);
      const before = await readFile(path, "utf8");
      await chmod(llmProsePath(path), 0o444);
      await writeFile(file, `## {team=${HUSTLE}}\nThe Hustle, at it again.\n`);

      await expect(handIn(dir, file)).rejects.toThrow(
        `Couldn't write ${llmProsePath(path)}, so nothing was handed in: EACCES`,
      );
      expect(await readFile(path, "utf8")).toBe(before);
    },
  );

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a draft it can't write leaves the LLM prose file as it was",
    async () => {
      const { dir, path, before, file } = await drafted(
        `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
      );
      await chmod(path, 0o444);

      await expect(handIn(dir, file)).rejects.toThrow(
        `Couldn't write ${path}, so nothing was handed in: EACCES`,
      );
      expect(await readFile(path, "utf8")).toBe(before);
      await expect(access(llmProsePath(path))).rejects.toThrow();

      await chmod(path, 0o644);
      await handIn(dir, file);
      const prose = await readFile(llmProsePath(path), "utf8");
      await chmod(path, 0o444);
      await writeFile(file, `## {team=${HUSTLE}}\nThe Hustle, at it again.\n`);

      await expect(handIn(dir, file)).rejects.toThrow("Couldn't write");
      expect(await readFile(llmProsePath(path), "utf8")).toBe(prose);
    },
  );

  test("with no draft, stops and says to run draft first", async () => {
    const { dir } = await fearTheTurtle(8);
    const file = join(dir, "reply.md");
    await writeFile(file, `## {team=${HUSTLE}}\nA blurb.\n`);

    await expect(handIn(dir, file)).rejects.toThrow(
      /^No draft in .*; run `lazy-pundit draft` first$/,
    );
  });

  test("writes the sections that pass, leaves a failing one as it was, and gives the retry prompt for it alone", async () => {
    const { dir, path, before, file } = await drafted(
      `## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n\n## {team=${HUSTLE}}\nThe Hustle are [12-0]{ev=record}.\n`,
    );
    const { prompt } = await assistantPrompt(dir);

    const result = await handIn(dir, file);

    const text = await readFile(path, "utf8");
    expect(result.sections).toEqual(["intro"]);
    expect(text).toContain(
      "## Intro {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n",
    );
    const hustle = /## Hail Mary Hustle \{team=[^}]+\}\n[^\n]*\n/;
    expect(text.match(hustle)?.[0]).toBe(before.match(hustle)?.[0]);
    const prose = parseLlmProseFile(
      "week-08.llm.md",
      await readFile(llmProsePath(path), "utf8"),
    );
    expect(Object.keys(prose.prose.blurbs)).toEqual([]);
    expect(result.retry?.what).toEqual(["Hail Mary Hustle's blurb"]);
    // The assistant has the prompt already, so the retry points back to it
    // and holds only the failing sections.
    const retry = result.retry?.prompt ?? "";
    expect(
      retry.startsWith(`${HAND_IN_POINTER}\n\n## Sections to rewrite\n`),
    ).toBe(true);
    expect(prompt).toContain("\n## League-wide items\n");
    expect(retry).not.toContain("## League-wide items");
    expect(retry).not.toContain("## Teams");
    expect(retry).toContain(
      `### Hail Mary Hustle (team id ${HUSTLE}), section {team=${HUSTLE}}\nYou wrote:\nThe Hustle are [12-0]{ev=record}.\nThe check found:\n- "12-0" (cites record): wrong, record is 1-7`,
    );
    expect(retry).not.toContain("section {intro}");
  });

  test("gives the same sections to rewrite as the keyed gate's retry, which still holds the whole first-draft prompt", async () => {
    const failing = `## {team=${HUSTLE}}\nThe Hustle are [12-0]{ev=record}.`;
    const keyed = await withLlm(
      (await week8Reply()).replace(/## \{team=sleeper:9\}\n[^\n]*/, failing),
      `## {team=${HUSTLE}}\nThe Hustle are [1-7]{ev=record}.`,
    );
    const { llm } = keyed;
    await draft(keyed.dir, keyed.deps);
    const { dir, file } = await drafted(failing);

    const result = await handIn(dir, file);

    const [first, again] = llm.requests as [LlmRequest, LlmRequest];
    expect(again.system).toBe(first.system);
    expect(
      again.prompt.startsWith(`${first.prompt}\n\n## Sections to rewrite\n`),
    ).toBe(true);
    const handedIn = result.retry?.prompt ?? "";
    expect(handedIn.slice(handedIn.indexOf("## Sections to rewrite"))).toBe(
      again.prompt.slice(again.prompt.indexOf("## Sections to rewrite")),
    );
  });

  test("writes a reply's sections in place whatever their order in it", async () => {
    const { dir, path, file } = await drafted(
      `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n\n## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n`,
    );

    await handIn(dir, file);

    const text = await readFile(path, "utf8");
    expect(text).toContain(
      "## Intro {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n",
    );
    expect(text).toContain(
      `## Hail Mary Hustle {team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
  });

  test("names the failing sections in draft order, whatever the reply's order", async () => {
    const { dir, file } = await drafted(
      `## {team=${HUSTLE}}\nThe Hustle are [12-0]{ev=record}.\n\n## {intro}\nA quiet week but for [999.99]{ev=wk.high}.\n`,
    );

    const result = await handIn(dir, file);

    expect(result.sections).toEqual([]);
    expect(result.retry?.what).toEqual([
      "the week intro",
      "Hail Mary Hustle's blurb",
    ]);
  });

  test("hands in the rewritten section, now passing, with nothing left to rewrite", async () => {
    const { dir, path, file } = await drafted(
      `## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n\n## {team=${HUSTLE}}\nThe Hustle are [12-0]{ev=record}.\n`,
    );
    await handIn(dir, file);
    await writeFile(file, `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`);

    const result = await handIn(dir, file);

    expect(result.sections).toEqual([HUSTLE]);
    expect(result.retry).toBeUndefined();
    expect(await readFile(path, "utf8")).toContain(
      `{team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
  });

  test("--keep writes a failing section's attempt with a gate failure for each fault", async () => {
    const { dir, path, file } = await drafted(
      `## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n\n## {team=${HUSTLE}}\nThe Hustle are [12-0]{ev=record}.\n`,
    );

    const result = await handIn(dir, file, { keep: true });

    expect(result.sections).toEqual(["intro", HUSTLE]);
    expect(result.retry).toBeUndefined();
    expect(await readFile(path, "utf8")).toContain(
      `{team=${HUSTLE}}\nThe Hustle are [12-0]{ev=record}.\n`,
    );
    const hustle = result.problems.filter((p) => p.team === HUSTLE);
    expect(hustle.map((p) => [p.text, p.gate])).toEqual([["12-0", true]]);
    expect(result.problems.filter((p) => p.team !== HUSTLE && p.gate)).toEqual(
      [],
    );
  });

  test("refuses a reply over a section the pundit edited, naming it and --force, writing nothing", async () => {
    const { dir, path, file } = await drafted(
      `## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n\n## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
    const edited = (await readFile(path, "utf8")).replace(
      /(## Hail Mary Hustle \{team=[^}]+\}\n)/,
      "$1My own words. ",
    );
    await writeFile(path, edited);

    await expect(handIn(dir, file)).rejects.toThrow(
      "The pundit has edited Hail Mary Hustle's blurb since the tool wrote it, so nothing was handed in. Hand it in again with --force to write over it.",
    );
    expect(await readFile(path, "utf8")).toBe(edited);
    await expect(access(llmProsePath(path))).rejects.toThrow();
  });

  test("names every edited section in one refusal", async () => {
    const { dir, path, file } = await drafted(
      `## {intro}\nA quiet week but for [133.22]{ev=wk.high}.\n\n## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
    await writeFile(
      path,
      (await readFile(path, "utf8"))
        .replace(/(## Hail Mary Hustle \{team=[^}]+\}\n)/, "$1My own words. ")
        .replace("## Intro {intro}\n", "## Intro {intro}\nMine too. "),
    );

    await expect(handIn(dir, file)).rejects.toThrow(
      "The pundit has edited the week intro and Hail Mary Hustle's blurb since the tool wrote them, so nothing was handed in. Hand them in again with --force to write over them.",
    );
  });

  test("--force writes over a section the pundit edited", async () => {
    const { dir, path, file } = await drafted(
      `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
    await writeFile(
      path,
      (await readFile(path, "utf8")).replace(
        /(## Hail Mary Hustle \{team=[^}]+\}\n)/,
        "$1My own words. ",
      ),
    );

    await handIn(dir, file, { force: true });

    expect(await readFile(path, "utf8")).toContain(
      `{team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
  });

  test("replaces a provider's best attempt the check has since auto-tagged without --force", async () => {
    const ws = await fearTheTurtle(8);
    const attempt = `## {team=${HUSTLE}}\nThe Hustle sit at 1-7.`;
    const full = (await week8Reply()).replace(
      new RegExp(`## \\{team=${HUSTLE}\\}\\n[^\\n]*`),
      attempt,
    );
    ws.deps.llm = scriptedLlm(full, attempt);
    ws.deps.env.anthropicApiKey = "sk-ant-api03-test-key";
    const { path } = await draft(ws.dir, ws.deps);
    expect(await readFile(path, "utf8")).toContain("sit at [1-7]{ev=record}");
    const file = join(ws.dir, "reply.md");
    await writeFile(file, `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`);

    await handIn(ws.dir, file);

    expect(await readFile(path, "utf8")).toContain(
      `{team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
  });

  test("replaces a stat line drafted before stakes were added without --force", async () => {
    const { dir, path, file } = await drafted(
      "## {team=sleeper:1}\nThe Bus rolls on.\n",
    );
    await writeLeagueFile(dir, `house-rules:\n${highScore()}`);

    await handIn(dir, file);

    expect(await readFile(path, "utf8")).toContain(
      "{team=sleeper:1}\nThe Bus rolls on.\n",
    );
  });

  test("replaces a section an earlier hand-in wrote without --force", async () => {
    const { dir, path, file } = await drafted(
      `## {team=${HUSTLE}}\nThe Hustle [lost to]{ev=w8.result} [Tank Brigade]{ev=w8.opponent} again.\n`,
    );
    await handIn(dir, file);
    await writeFile(file, `## {team=${HUSTLE}}\nThe Hustle, still hustling.\n`);

    await handIn(dir, file);

    expect(await readFile(path, "utf8")).toContain(
      `{team=${HUSTLE}}\nThe Hustle, still hustling.\n`,
    );
  });

  test("an LLM prose file whose assistant list names no section is refused, naming the file", () => {
    expect(() =>
      parseLlmProseFile(
        "week-08.llm.md",
        "---\nformat: 1\nseason: 2025\nweek: 8\ncreated_at: 2025-10-28T12:00:00.000Z\nassistant: [outro]\n---\n",
      ),
    ).toThrow(/^week-08\.llm\.md: /);
  });

  test("an LLM prose file written before assistants reads as the provider's", () => {
    const prose = parseLlmProseFile(
      "week-08.llm.md",
      `---\nformat: 1\nseason: 2025\nweek: 8\ncreated_at: 2025-10-28T12:00:00.000Z\n---\n\n## Intro {intro}\nWhat a week.\n\n## Hail Mary Hustle {team=${HUSTLE}}\nA blurb.\n`,
    );

    expect(prose.prose.blurbs[HUSTLE]).toBe("A blurb.");
    expect(prose.assistant).toEqual([]);
  });

  test.each([
    [
      "a heading not in the reply format",
      `## Hail Mary Hustle {team=${HUSTLE}}\nA blurb.\n`,
      `line 1: "## Hail Mary Hustle {team=${HUSTLE}}" isn't a section heading; write ## {intro} or ## {team=<team id>}`,
    ],
    [
      "text before the first heading",
      `Here's the week.\nEnjoy.\n## {team=${HUSTLE}}\nA blurb.\n`,
      "line 1: text before the first section heading",
    ],
    [
      "no section at all",
      "\n\n",
      "it holds no section; write each as ## {intro} or ## {team=<team id>} with its text under it",
    ],
    [
      "a team not in the draft",
      "## {team=sleeper:99}\nA blurb.\n",
      "line 1: no team sleeper:99 in week-08.md",
    ],
    [
      "a section twice",
      `## {team=${HUSTLE}}\nA blurb.\n## {team=${HUSTLE}}\nAnother.\n`,
      `line 3: {team=${HUSTLE}} comes twice, first at line 1`,
    ],
    [
      "two faults, in the reply's order",
      `## {team=${HUSTLE}}\n\n## {team=sleeper:99}\nA blurb.\n`,
      `line 1: {team=${HUSTLE}} has no text\nline 3: no team sleeper:99 in week-08.md`,
    ],
    [
      "an empty section",
      `## {team=${HUSTLE}}\n\n## {intro}\nAn intro.\n`,
      `line 1: {team=${HUSTLE}} has no text`,
    ],
  ])(
    "refuses a reply with %s, saying which, before writing anything",
    async (_, reply, why) => {
      const { dir, path, before, file } = await drafted(reply);

      await expect(handIn(dir, file)).rejects.toMatchObject({
        message: `${file} can't be handed in, so nothing was written:\n${why}`,
      });
      expect(await readFile(path, "utf8")).toBe(before);
      await expect(access(llmProsePath(path))).rejects.toThrow();
    },
  );

  test("refuses an intro when the draft's persona turns the intro off", async () => {
    const ws = await fearTheTurtle(8);
    await writePersona(
      ws.dir,
      "---\nformat: 1\npreset: broadcast\nintro: off\n---\n",
    );
    const { path } = await draft(ws.dir, ws.deps);
    const file = join(ws.dir, "reply.md");
    await writeFile(file, "## {intro}\nAn intro.\n");

    await expect(handIn(ws.dir, file)).rejects.toThrow(
      "line 1: week-08.md was drafted with a persona that turns the week intro off, so it takes no {intro}",
    );
    expect(await readFile(path, "utf8")).not.toContain("An intro.");
  });
});
